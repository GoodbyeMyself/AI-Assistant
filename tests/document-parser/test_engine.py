"""Real Pillow/PDFium checks; OCR subprocess responses are explicitly mocked."""

from contextlib import closing
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
import pypdfium2 as pdfium

spec = importlib.util.spec_from_file_location(
    "parser_engine",
    (
        Path(os.environ["PARSER_SOURCE"])
        if "PARSER_SOURCE" in os.environ
        else Path(__file__).parents[2] / "services/document-parser"
    )
    / "engine.py",
)
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)
HEADER = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"


class EngineTests(unittest.TestCase):
    # Verify ocr mock chinese english and low quality.
    def test_ocr_mock_chinese_english_and_low_quality(self):
        with Image.new("RGB", (100, 100), "white") as image:
            for word in ["中文识别", "Hello"]:
                data = (HEADER + "5\t1\t1\t1\t1\t1\t0\t0\t10\t10\t95\t" + word + "\n").encode()
                with patch.object(engine, "run_tesseract", return_value=data.decode()):
                    section = engine.ocr(image, 2)
                    self.assertEqual(section["text"], word)
                    self.assertEqual(section["pageNumber"], 2)
            with patch.object(engine, "run_tesseract", return_value=HEADER):
                with self.assertRaisesRegex(ValueError, "OCR_NO_TEXT"):
                    engine.ocr(image, 1)
            data = (HEADER + "5\t1\t1\t1\t1\t1\t0\t0\t10\t10\t20\tx\n").encode()
            with patch.object(engine, "run_tesseract", return_value=data.decode()):
                with self.assertRaisesRegex(ValueError, "OCR_LOW_CONFIDENCE"):
                    engine.ocr(image, 1)

    # Verify real pdf render and page limit with mock ocr.
    def test_real_pdf_render_and_page_limit_with_mock_ocr(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "blank.pdf")
            with closing(pdfium.PdfDocument.new()) as pdf:
                pdf.new_page(200, 200).close()
                pdf.new_page(200, 200).close()
                pdf.save(path)
            with self.assertRaisesRegex(ValueError, "DOCUMENT_TOO_LONG"):
                engine.parse(path, "pdf", 1, 1000)
            with patch.object(
                engine,
                "ocr",
                side_effect=lambda image, number: {
                    "location": str(number),
                    "text": "mock recognized",
                    "pageNumber": number,
                    "method": "ocr",
                    "confidence": 0.95,
                },
            ) as mocked:
                result = engine.parse(path, "pdf", 2, 1000)
                self.assertEqual(len(result["sections"]), 2)
                self.assertEqual(mocked.call_count, 2)

    # Verify image magic and pixel limit.
    def test_image_magic_and_pixel_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "image")
            Image.new("RGB", (50, 50)).save(path, format="PNG")
            with self.assertRaisesRegex(ValueError, "INVALID_FILE_TYPE"):
                engine.parse(path, "jpg", 1, 1000)
            with patch.object(engine, "MAX_PIXELS", 10):
                with Image.open(path) as image:
                    with self.assertRaisesRegex(ValueError, "IMAGE_TOO_LARGE"):
                        engine.ocr(image, 1)


if __name__ == "__main__":
    unittest.main()
