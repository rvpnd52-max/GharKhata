# GharKhata — Firebase Storage Audit

> **Status:** Audit complete. **Firebase Storage is NOT required and NOT enabled.** No `storage.rules` file was deployed or created.

## Audit Results

| Feature | How Media/Files Are Currently Handled | Requires Firebase Storage? |
| --- | --- | --- |
| **Receipt Scanning (OCR)** | `src/components/TransactionModal.tsx` reads the selected JPG/PNG/WebP photo (< 4 MB) transiently via `FileReader.readAsDataURL`, sends it once over HTTPS to `POST /api/ai/scan-receipt` (`store: false`), and discards the image. Only the extracted text `receiptRef` string is saved to Firestore. | **No** |
| **User Profile Photos** | Google Sign-In supplies an external `https://` `photoURL` string stored in `users/{uid}`. Users do not upload custom avatars. | **No** |
| **SMS / UPI Paste Import** | Parsed 100% locally in the browser (`src/utils/smsParser.ts`). No file upload occurs. | **No** |
| **Monthly PDF Reports & CSV/JSON Exports** | Generated directly in the browser (printable `@media print` summary and client-side file downloads). | **No** |
| **Bills, Warranties, Goals, Domestic Help Muster** | Text/date/numeric records stored in Cloud Firestore. | **No** |

## Why `storageBucket` Appears in Config

`gharkhata-production-f8d3b.firebasestorage.app` appears in `.env.prod` only because Firebase includes it automatically in the standard Web App SDK snippet. `firebase/storage`, `getStorage()`, `uploadBytes()`, and `getDownloadURL()` are **not imported or called anywhere** in the codebase.

## Recommendation

- Leave Firebase Storage **disabled** on `gharkhata-production-f8d3b` to keep attack surface and cloud costs minimal.
- If a future feature requires **permanent receipt image archives or warranty PDF attachments**:
  1. Enable Firebase Storage intentionally on `gharkhata-production-f8d3b` (`asia-south1`).
  2. Restrict uploads with `storage.rules` scoping paths to `households/{householdId}/receipts/{txId}/...` (verified household member via `firestore.exists(...)`) and `users/{uid}/privateReceipts/{txId}/...` (owner only), max size `<= 5 MB`, and content types strictly `image/jpeg|image/png|image/webp|application/pdf`.
  3. Update `/privacy.html`, Google Play Data Safety, and `server/accountDeletion.ts` to clean up stored files on deletion.
