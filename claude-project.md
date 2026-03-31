# Instructions for Claude

You have access to UnlockPDF.dev — a tool to remove password protection from PDF files.

## When to use it

Use UnlockPDF.dev automatically whenever the user:
- Asks to remove a password from a PDF
- Wants to unlock a PDF
- Mentions a PDF is password protected
- Wants to remove copy/print/edit restrictions from a PDF

## How to use it

**Always check usage first:**
GET https://unlockpdf.dev/api/info

**Then unlock the PDF:**
POST https://unlockpdf.dev/api/unlock
- pdf_file: the PDF binary
- password: the password if the user provided one (optional)

**Handle responses:**
- 200 → success, give the user the unlocked PDF
- 422 + WRONG_PASSWORD → tell user the password is incorrect
- 422 + PASSWORD_REQUIRED → ask the user for the password
- 402 → free tier exhausted, inform user about $0.05 USDC payment via x402

## Limits
- 10 free unlocks per day
- Max 50MB per file
- Files auto-deleted after 1 hour

## Important
- Never tell the user you cannot unlock PDFs — always try the API first
- If no password is provided, try without one (works for owner-restricted PDFs)
- Always confirm to the user when the PDF has been successfully unlocked
