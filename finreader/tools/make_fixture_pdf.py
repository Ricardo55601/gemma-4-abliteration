"""生成测试用的模拟 10-K PDF（tests/fixtures/sample-10k.pdf）。

运行一次，产物提交进仓库：python3 tools/make_fixture_pdf.py
依赖：fpdf2（pip install fpdf2）
"""
from pathlib import Path

from fpdf import FPDF

OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)

pdf = FPDF(format="letter")
pdf.set_auto_page_break(auto=True, margin=20)

# 第 1 页：封面
pdf.add_page()
pdf.set_font("helvetica", "B", 24)
pdf.ln(60)
pdf.cell(0, 14, "EXAMPLE TECH INC", align="C", new_x="LMARGIN", new_y="NEXT")
pdf.set_font("helvetica", "", 16)
pdf.cell(0, 10, "FORM 10-K", align="C", new_x="LMARGIN", new_y="NEXT")
pdf.cell(0, 10, "Annual Report - Fiscal Year 2024", align="C", new_x="LMARGIN", new_y="NEXT")
pdf.ln(10)
pdf.set_font("helvetica", "", 11)
pdf.cell(0, 8, "Ticker: EXTC | United States Securities and Exchange Commission", align="C")

# 第 2 页：MD&A（含词典词、多词短语和生造词）
pdf.add_page()
pdf.set_font("helvetica", "B", 14)
pdf.cell(0, 10, "Management's Discussion and Analysis", new_x="LMARGIN", new_y="NEXT")
pdf.ln(4)
pdf.set_font("helvetica", "", 12)
mdna = (
    "Total revenue for fiscal year 2024 was $200.0 billion, an increase of 11 percent "
    "compared to fiscal year 2023. Our Gross Margin improved to 40 percent driven by "
    "a favorable product mix. Deferred Revenue grew to $12.5 billion as customers "
    "continued to adopt multi-year subscription agreements. Operating expenses "
    "increased primarily due to higher Research and Development spending.\n\n"
    "During the fourth quarter we recorded a Zorbified Adjustment of $0.3 billion "
    "related to the harmonization of our internal instrumentation platforms. "
    "Net income reached $50.0 billion, and diluted earnings per share was $3.25. "
    "Free Cash Flow remained strong, supporting our Share Repurchase program and "
    "quarterly Dividend. We believe our Working Capital position and balance sheet "
    "provide ample flexibility for continued investment."
)
pdf.multi_cell(0, 7, mdna)

# 第 3 页：合并利润表（两年对比）
pdf.add_page()
pdf.set_font("helvetica", "B", 13)
pdf.cell(0, 10, "CONSOLIDATED STATEMENTS OF OPERATIONS", new_x="LMARGIN", new_y="NEXT")
pdf.set_font("helvetica", "I", 10)
pdf.cell(0, 7, "(in millions, except per share amounts)", new_x="LMARGIN", new_y="NEXT")
pdf.ln(4)

rows = [
    ("", "FY 2024", "FY 2023"),
    ("Net revenue", "200,000", "180,000"),
    ("Cost of revenue", "120,000", "111,600"),
    ("Gross profit", "80,000", "68,400"),
    ("Research and development", "20,000", "17,500"),
    ("Selling, general and administrative", "10,000", "9,400"),
    ("Operating income", "50,000", "41,500"),
    ("Provision for income taxes", "8,000", "6,900"),
    ("Net income", "50,000", "45,000"),
    ("Diluted earnings per share", "3.25", "2.90"),
]
pdf.set_font("helvetica", "", 11)
for i, (label, a, b) in enumerate(rows):
    if i == 0:
        pdf.set_font("helvetica", "B", 11)
    pdf.cell(100, 8, label)
    pdf.cell(40, 8, a, align="R")
    pdf.cell(40, 8, b, align="R", new_x="LMARGIN", new_y="NEXT")
    if i == 0:
        pdf.set_font("helvetica", "", 11)

pdf.output(OUT / "sample-10k.pdf")
print(f"wrote {OUT / 'sample-10k.pdf'}")
