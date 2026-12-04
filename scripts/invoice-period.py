"""Return billing-period evidence only; never output invoice/customer text."""
import json
import re
import sys
from pypdf import PdfReader

text = '\n'.join(page.extract_text() or '' for page in PdfReader(sys.argv[1]).pages)
lines = text.splitlines()
import calendar
periods = set()
for line in lines:
    match = re.search(r'gültig\s+von\s+(\d{2})\.(\d{2})\.(\d{4})\s+bis\s+(\d{2})\.(\d{2})\.(\d{4})', line, re.I)
    if match:
        day, month, year, end_day, end_month, end_year = map(int, match.groups())
        if day == 1 and month == end_month and year == end_year and end_day == calendar.monthrange(year, month)[1]:
            periods.add(f'{year:04}-{month:02}')
print(json.dumps(sorted(periods)))
