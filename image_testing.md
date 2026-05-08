# Image Integration Testing Playbook

## Rules for Testing Image-Based APIs

- Always use base64-encoded images for all tests and requests.
- Accepted formats: JPEG, PNG, WEBP only.
- Do not use SVG, BMP, HEIC, or other formats.
- Do not upload blank, solid-color, or uniform-variance images.
- Every image must contain real visual features — objects, edges, textures, or text.
- If the image is not PNG/JPEG/WEBP, transcode it to PNG or JPEG before upload.
- If the image is animated (GIF, APNG, WEBP animation), extract the first frame only.
- Resize large images to reasonable bounds (avoid oversized payloads).
- Always re-detect and update the MIME after transformations.

## Document Scanner Test Checklist
1. Pick a real document image (e.g., a photo of printed text or a PDF screenshot)
2. Encode as base64
3. POST to /api/documents/extract with image_base64, image_type (image/jpeg), document_type
4. Verify response has: extracted_text, key_clauses, summary, document_type
5. Verify extracted_text is non-empty and contains recognizable words from the document
