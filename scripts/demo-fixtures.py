"""Generate synthetic PDF fixtures for the offline demo."""

import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen.canvas import Canvas


def write_fixture(path, start, end):
    pdf = Canvas(str(path), pagesize=A5)
    pdf.setTitle("Synthetic invoice fixture")
    pdf.setAuthor("Monthly Transit Invoice Agent")
    pdf.setFillColor(colors.HexColor("#173651"))
    pdf.setFont("Helvetica-Bold", 12)
    pdf.drawString(36, 542, "SYNTHETIC TEST FIXTURE")
    pdf.setFont("Helvetica-Bold", 23)
    pdf.drawString(36, 505, "Sample transit invoice")
    pdf.setStrokeColor(colors.HexColor("#C4D0DC"))
    pdf.line(36, 479, A5[0] - 36, 479)

    pdf.setFillColor(colors.HexColor("#283A4B"))
    pdf.setFont("Helvetica", 12)
    pdf.drawString(36, 445, "Creation date: 07.04.2026")
    pdf.drawString(36, 416, f"Gültig von {start} bis {end}")
    pdf.drawString(36, 54, "Demo data only. No account or payment details.")
    pdf.showPage()
    pdf.save()


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    write_fixture(directory / "march.pdf", "01.03.2026", "31.03.2026")
    write_fixture(directory / "april.pdf", "01.04.2026", "30.04.2026")
