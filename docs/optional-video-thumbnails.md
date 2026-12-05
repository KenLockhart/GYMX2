# Optional video thumbnails

Custom posters are optional image uploads stored in the private `video-thumbnails` bucket. A registered random object path is bound to the canonical video owner and either a Library video UUID or a Community `(post UUID, provider UID)` pair. The server fully decodes the stored raster image before activation. Readers sign only an active registry entry whose exact binding and path match the already-authorized video.

Library uploads may include a thumbnail at creation, and the existing Library edit dialog can add, replace, or remove one later. Ordinary metadata edits leave the reference intact. Library cards carry a short digest of the exact validated registry path as an opaque URL revision so replacing or removing a poster changes the image request after refresh; the stored path is never sent to the browser. Community video posts may include a thumbnail when first posted; this base has no Community post media editor, so existing Community videos cannot be given a custom poster without reposting.

The Library TUS endpoint returns the local video UUID in `X-GYMX2-Video-Id` after a successful upload. Client integrations must use this canonical UUID for Library bindings; provider UIDs are identifiers, not ownership proof.

The current Program intro and released-day pages sign posters only after their existing exact intro/day authorization checks. The generic `/api/videos/:id/thumbnail` route remains unavailable to `paid_program_exclusive` videos. When the separate Program Videos work is integrated, its `/api/programs/:id/thumbnail` route should retain its own Program intro authorization first, then resolve the same active Library thumbnail using the exact canonical owner/video pair. It must not route paid lesson posters through the generic Library endpoint; released-day playback uses the exact Program/day grant gate already present in the day page.

On-device-only live and form camera capture remains unchanged because it does not create a retained video upload.
