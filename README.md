# Sidekiq

A toolkit for teachers in a single web page. Everything runs in the browser: files you convert are never uploaded, and what you save stays in your own browser.

**Live site:** https://pntlsta.github.io/sidekiq (once GitHub Pages is turned on)

## Tools

- **Writing:** word counter, reading level, AI writing check, compare texts, text cleanup, feedback comments
- **PDF:** Fill PDF form (just the form's own boxes, like Chrome; works on restricted forms such as USCIS forms), PDF editor (fill in forms, sign, add text, check marks and images, draw, highlight, white out, redact, reorder/rotate/duplicate/delete pages, add blank pages or another PDF, watermark, page numbers, flatten), secure redaction, compress, unlock (with the password), merge, split, PDF to images, images to PDF, PDF to text
- **Files:** image converter, Word to PDF and text, text to Word, spreadsheet converter
- **Grading:** quick grader, weighted grades, rubric builder
- **Course:** Canvas-style module builder, citation maker (MLA 9 and APA 7)
- **Classroom:** time clock, class timer, name picker and groups

## Turn on the website

Settings → Pages → Deploy from a branch → `main` → `/ (root)` → Save. The site is live about a minute later.

## Your data

Saved work (courses, punches, rubrics, comments, citations) lives in your browser's site storage. Clearing cookies and site data deletes it, and it does not move between browsers or devices. Use **Back up (.json)** and **Restore** in the module builder to keep a copy or move it.

## Notes

- No build step: edit `index.html` (and `pdf-tools.js` for the PDF tools) and push.
- Redaction is real: pages with redaction boxes are rebuilt as images, so the covered text is removed, not just hidden.
- File converters load these libraries from public CDNs the first time they are used: pdf-lib, jsPDF, PDF.js, mammoth, SheetJS, docx and JSZip.
- The "Ask Claude" and "Draft with Claude" features only work when the page is opened as a Claude artifact; on this site they are hidden.
