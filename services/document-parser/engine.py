"""Local-only extraction. Called in a disposable, bounded subprocess."""

# 由 server.py 以子进程方式调用：argv 传入本地文件路径、扩展名与字符/页数上限；
# 成功/失败均通过 stdout 输出单行 JSON，供父进程解析；不在此进程内对外联网。

from contextlib import closing
import csv
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import warnings

# Linux 容器内对当前进程（及 fork 出的 tesseract）施加硬上限，
# 父进程 HTTP 层仍可用 ENGINE_TIMEOUT 兜底，此处限制单任务资源峰值。
if __name__ == "__main__" and sys.platform == "linux":
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CPU, (90, 90))
    resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024 * 1024, 32 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

from PIL import Image, ImageOps, UnidentifiedImageError
import pypdfium2 as pdfium

# 单帧/单页渲染像素上限，与 PIL DecompressionBomb 联动拒绝恶意超大图。
MAX_PIXELS = 20_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


def run_tesseract(path):
    # Tesseract 输出 TSV 至临时文件，先 tell() 校验体积再 read，避免巨型 OCR 结果占满堆。
    with tempfile.TemporaryFile() as output:
        subprocess.run(
            ["tesseract", str(path), "stdout", "-l", "chi_sim+eng", "tsv"],
            stdout=output,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=40,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        )
        if output.tell() > 16 * 1024 * 1024:
            raise ValueError("DOCUMENT_TOO_LONG")
        output.seek(0)
        return output.read().decode("utf-8")


def ocr(image, page_number):
    if image.width * image.height > MAX_PIXELS:
        raise ValueError("IMAGE_TOO_LARGE")

    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "page.png"
        # 统一为 RGB+白底：透明 PNG、旋转 EXIF 在 OCR 前规范化，提高 chi_sim+eng 识别稳定性。
        with ImageOps.exif_transpose(image) as oriented:
            with oriented.convert("RGBA") as rgba:
                with Image.new("RGB", rgba.size, "white") as normalized:
                    with rgba.getchannel("A") as alpha:
                        normalized.paste(rgba, mask=alpha)
                    normalized.save(path)
        tsv = run_tesseract(path)

    # TSV level=5 为 word 级；按 block/par/line 聚合为行文本，并收集 conf 供质量门槛使用。
    lines = {}
    confidence = []
    for word in csv.DictReader(io.StringIO(tsv), delimiter="\t"):
        if word["level"] != "5" or not word.get("text", "").strip():
            continue
        key = (word["block_num"], word["par_num"], word["line_num"])
        lines.setdefault(key, []).append(word["text"])
        confidence.append(float(word["conf"]))

    text = "\n".join(" ".join(words) for words in lines.values()).strip()
    if not text:
        raise ValueError("OCR_NO_TEXT")

    # conf 为 0–100，均值低于 50% 视为不可信 OCR，与平台侧「无有效正文」语义一致。
    score = sum(confidence) / len(confidence) / 100
    if score < 0.5:
        raise ValueError("OCR_LOW_CONFIDENCE")

    return {
        "location": f"第 {page_number} 页（OCR）",
        "text": text,
        "pageNumber": page_number,
        "method": "ocr",
        "confidence": round(score, 4),
    }


def parse(path, extension, max_pages, max_characters):
    """
    从本地文件提取分段正文。

    返回 {"sections": [...]}，每段含 location、text、pageNumber、method（及 OCR 时的 confidence）；
    累计字符数超过 max_characters 或页数超过 max_pages 时抛出 DOCUMENT_TOO_LONG 等 ValueError。
    """
    sections = []
    characters = 0

    def append(section):
        # 跨 section 累计字符，与 query maxCharacters 对齐，防止单页不超限但总量爆炸。
        nonlocal characters
        characters += len(section["text"])
        if characters > max_characters:
            raise ValueError("DOCUMENT_TOO_LONG")
        sections.append(section)

    if extension == "pdf":
        with open(path, "rb") as source:
            signature = source.read(5)
        if signature != b"%PDF-":
            raise ValueError("INVALID_FILE_TYPE")

        with closing(pdfium.PdfDocument(path)) as document:
            if len(document) > max_pages:
                raise ValueError("DOCUMENT_TOO_LONG")

            for index in range(len(document)):
                with closing(document[index]) as page:
                    with closing(page.get_textpage()) as textpage:
                        # 本页 text layer 字符数加上已累积量不得超过上限。
                        if textpage.count_chars() > max_characters - characters:
                            raise ValueError("DOCUMENT_TOO_LONG")
                        text = textpage.get_text_bounded().strip()

                    # 纯文本且无嵌入图：直接 text layer，更快且无需 OCR；
                    # 扫描页、纯图页或图文混排（有图对象）则 2x 渲染后走 ocr。
                    has_images = any(
                        obj.type == pdfium.raw.FPDF_PAGEOBJ_IMAGE for obj in page.get_objects()
                    )
                    if text and not has_images:
                        append(
                            {
                                "location": f"第 {index + 1} 页",
                                "text": text,
                                "pageNumber": index + 1,
                                "method": "text",
                            }
                        )
                    else:
                        width, height = page.get_size()
                        if not math.isfinite(width * height) or width <= 0 or height <= 0:
                            raise ValueError("INVALID_FILE_TYPE")
                        if math.ceil(width * 2) * math.ceil(height * 2) > MAX_PIXELS:
                            raise ValueError("IMAGE_TOO_LARGE")

                        bitmap = page.render(scale=2)
                        try:
                            with bitmap.to_pil() as image:
                                append(ocr(image, index + 1))
                        finally:
                            bitmap.close()

    elif extension in {"png", "jpg", "jpeg"}:
        with Image.open(path) as image:
            # 扩展名与真实 format 不一致、或多帧 GIF 等一律 INVALID_FILE_TYPE。
            expected = "PNG" if extension == "png" else "JPEG"
            if image.format != expected or getattr(image, "n_frames", 1) != 1:
                raise ValueError("INVALID_FILE_TYPE")
            append(ocr(image, 1))
    else:
        raise ValueError("INVALID_FILE_TYPE")

    if not sections:
        raise ValueError("OCR_NO_TEXT")
    return {"sections": sections}


if __name__ == "__main__":
    try:
        result = parse(sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        result = {"error": "IMAGE_TOO_LARGE"}
    except UnidentifiedImageError:
        result = {"error": "INVALID_FILE_TYPE"}
    except subprocess.TimeoutExpired:
        result = {"error": "PROCESSING_TIMEOUT"}
    except ValueError as error:
        # 白名单错误码原样返回；其它 ValueError（含未知消息）映射 PARSE_FAILED，不泄露堆栈字符串。
        known = {
            "IMAGE_TOO_LARGE",
            "DOCUMENT_TOO_LONG",
            "INVALID_FILE_TYPE",
            "OCR_NO_TEXT",
            "OCR_LOW_CONFIDENCE",
        }
        result = {"error": str(error) if str(error) in known else "PARSE_FAILED"}
    except Exception:
        result = {"error": "PARSE_FAILED"}
    # 单行 JSON 便于父进程按行/文件大小校验；ensure_ascii=False 保留中文正文。
    print(json.dumps(result, ensure_ascii=False))
