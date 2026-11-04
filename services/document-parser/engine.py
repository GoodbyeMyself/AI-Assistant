"""Local-only extraction. Called in a disposable, bounded subprocess."""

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

# The HTTP parent remains available if a native decoder exceeds a child budget.
if __name__ == "__main__" and sys.platform == "linux":
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CPU, (90, 90))
    resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024 * 1024, 32 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

from PIL import Image, ImageOps, UnidentifiedImageError
import pypdfium2 as pdfium

MAX_PIXELS = 20_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


# Run tesseract.
def run_tesseract(path):
    # Keep native OCR output off the Python heap until its size has been checked.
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


# Ocr.
def ocr(image, page_number):
    if image.width * image.height > MAX_PIXELS:
        raise ValueError("IMAGE_TOO_LARGE")
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "page.png"
        with ImageOps.exif_transpose(image) as oriented:
            with oriented.convert("RGBA") as rgba:
                with Image.new("RGB", rgba.size, "white") as normalized:
                    with rgba.getchannel("A") as alpha:
                        normalized.paste(rgba, mask=alpha)
                    normalized.save(path)
        tsv = run_tesseract(path)
    lines = {}
    confidence = []
    for word in csv.DictReader(io.StringIO(tsv), delimiter="\t"):
        if word["level"] != "5" or not word.get("text", "").strip():
            continue
        key = (word["block_num"], word["par_num"], word["line_num"])
        lines.setdefault(key, []).append(word["text"])
        confidence.append(float(word["conf"]))
    text = "\n".join(" ".join(words) for words in lines.values()).strip()
    # Never treat an unreadable/empty page as a successfully extracted page.
    if not text:
        raise ValueError("OCR_NO_TEXT")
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


# Parse.
def parse(path, extension, max_pages, max_characters):
    sections = []
    characters = 0

    # Append.
    def append(section):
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
                        if textpage.count_chars() > max_characters - characters:
                            raise ValueError("DOCUMENT_TOO_LONG")
                        text = textpage.get_text_bounded().strip()
                    # Pages with embedded images use full-page OCR, including mixed content.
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
    print(json.dumps(result, ensure_ascii=False))
