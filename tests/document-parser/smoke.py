"""Real-engine smoke suite. Run in the parser image; never uses a model/API key.

Mount this test directory at /tests and optionally a Chinese font at /fixtures/font.ttc.
Runs its own HTTP server without publishing any host port. Synthetic fixtures only.
"""

from contextlib import closing
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from PIL import Image, ImageDraw, ImageFont
import pypdfium2 as pdfium

ROOT = Path(os.environ.get("PARSER_SOURCE", "/app"))


# Text pdf.
def text_pdf():
    stream = "BT /F1 18 Tf 20 100 Td (Document text page) Tj ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    result = "%PDF-1.4\n"
    offsets = []
    for number, obj in enumerate(objects, 1):
        offsets.append(len(result))
        result += f"{number} 0 obj\n{obj}\nendobj\n"
    xref = len(result)
    result += "xref\n0 6\n0000000000 65535 f \n"
    result += "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    result += f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF"
    return result.encode("ascii")


# Image bytes.
def image_bytes(text, font=None):
    image = Image.new("RGB", (1200, 240), "white")
    ImageDraw.Draw(image).text(
        (35, 70), text, fill="black", font=font or ImageFont.load_default(size=52)
    )
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    image.close()
    return stream.getvalue()


class RealOCRTests(unittest.TestCase):
    # SetUpClass.
    @classmethod
    def setUpClass(cls):
        cls.token = secrets.token_hex(32)
        cls.server = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")],
            env={**os.environ, "DOCUMENT_PARSER_TOKEN": cls.token},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        for _ in range(100):
            if cls.server.poll() is not None:
                raise RuntimeError(cls.server.stderr.read().decode())
            try:
                with urlopen("http://127.0.0.1:8090/health", timeout=1) as response:
                    if response.status == 200:
                        return
            except (URLError, OSError):
                time.sleep(0.1)
        cls.server.terminate()
        cls.server.wait(timeout=5)
        raise RuntimeError("Parser health timeout")

    # TearDownClass.
    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=5)
        cls.server.stderr.close()

    # Parse.
    def parse(self, data, extension="png", pages=100, characters=100000):
        request = Request(
            f"http://127.0.0.1:8090/parse?extension={extension}&maxPages={pages}&maxCharacters={characters}",
            data=data,
            headers={
                "Authorization": "Bearer " + self.token,
                "Content-Type": "application/octet-stream",
            },
        )
        try:
            response = urlopen(request, timeout=110)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    # Verify real english image.
    def test_real_english_image(self):
        status, result = self.parse(image_bytes("DOCUMENT OCR TEST 12345"))
        self.assertEqual(status, 200, result)
        section = result["sections"][0]
        self.assertIn("DOCUMENT", section["text"])
        self.assertIn("12345", section["text"])
        self.assertEqual(section["method"], "ocr")
        self.assertGreaterEqual(section["confidence"], 0.5)

    # Verify real chinese image.
    def test_real_chinese_image(self):
        font_path = os.environ.get("OCR_TEST_CHINESE_FONT")
        if not font_path:
            self.skipTest("Set OCR_TEST_CHINESE_FONT to a mounted Chinese font")
        font = ImageFont.truetype(font_path, 60)
        status, result = self.parse(image_bytes("中文文档识别测试", font))
        self.assertEqual(status, 200, result)
        text = result["sections"][0]["text"].replace(" ", "")
        self.assertIn("中文", text)
        self.assertIn("测试", text)

    # Verify real text pdf and limits.
    def test_real_text_pdf_and_limits(self):
        status, result = self.parse(text_pdf(), "pdf")
        self.assertEqual(status, 200, result)
        self.assertIn("Document text page", result["sections"][0]["text"])
        self.assertEqual(result["sections"][0]["method"], "text")
        status, result = self.parse(b"not a pdf", "pdf")
        self.assertEqual(status, 422)
        self.assertEqual(result["error"], "INVALID_FILE_TYPE")

    # Verify real mixed pdf.
    def test_real_mixed_pdf(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "mixed.pdf"
            with closing(pdfium.PdfDocument(text_pdf())) as pdf:
                with closing(pdf.new_page(600, 120)) as page:
                    with Image.open(io.BytesIO(image_bytes("SCANNED PAGE 67890"))) as image:
                        bitmap = pdfium.PdfBitmap.from_pil(image)
                        try:
                            obj = pdfium.PdfImage.new(pdf)
                            obj.set_bitmap(bitmap)
                            obj.set_matrix(pdfium.PdfMatrix(600, 0, 0, 120, 0, 0))
                            page.insert_obj(obj)
                            page.gen_content()
                        finally:
                            bitmap.close()
                pdf.save(path)
            status, result = self.parse(path.read_bytes(), "pdf")
            self.assertEqual(status, 200, result)
            self.assertEqual([section["method"] for section in result["sections"]], ["text", "ocr"])
            self.assertIn("67890", result["sections"][1]["text"])
            status, result = self.parse(path.read_bytes(), "pdf", pages=1)
            self.assertEqual(status, 422)
            self.assertEqual(result["error"], "DOCUMENT_TOO_LONG")

    # Verify real same page text and image.
    def test_real_same_page_text_and_image(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "same-page.pdf"
            with closing(pdfium.PdfDocument(text_pdf())) as pdf:
                with closing(pdf[0]) as page:
                    with Image.open(io.BytesIO(image_bytes("SCANNED AREA 45678"))) as image:
                        bitmap = pdfium.PdfBitmap.from_pil(image)
                        try:
                            obj = pdfium.PdfImage.new(pdf)
                            obj.set_bitmap(bitmap)
                            obj.set_matrix(pdfium.PdfMatrix(500, 0, 0, 90, 0, 0))
                            page.insert_obj(obj)
                            page.gen_content()
                        finally:
                            bitmap.close()
                pdf.save(path)
            status, result = self.parse(path.read_bytes(), "pdf")
            self.assertEqual(status, 200, result)
            self.assertEqual(result["sections"][0]["method"], "ocr")
            self.assertIn("45678", result["sections"][0]["text"])

    # Verify real transparent image.
    def test_real_transparent_image(self):
        image = Image.new("RGBA", (1200, 240), (0, 0, 0, 0))
        ImageDraw.Draw(image).text(
            (35, 70), "TRANSPARENT OCR 12345", fill="black", font=ImageFont.load_default(size=52)
        )
        stream = io.BytesIO()
        image.save(stream, format="PNG")
        image.close()
        status, result = self.parse(stream.getvalue())
        self.assertEqual(status, 200, result)
        self.assertIn("TRANSPARENT", result["sections"][0]["text"])

    # Verify real blank and forged image rejected.
    def test_real_blank_and_forged_image_rejected(self):
        status, result = self.parse(image_bytes(""))
        self.assertEqual(status, 422, result)
        self.assertEqual(result["error"], "OCR_NO_TEXT")
        status, result = self.parse(image_bytes("HELLO"), "jpg")
        self.assertEqual(status, 422)
        self.assertEqual(result["error"], "INVALID_FILE_TYPE")


if __name__ == "__main__":
    unittest.main(verbosity=2)
