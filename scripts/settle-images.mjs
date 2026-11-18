/**
 * Make a full-page screenshot show the design, not the loading state.
 *
 * Every poster below the fold is `loading="lazy"`, and a full-page shot taken
 * from the top never scrolls past them, so the request can be held until the
 * viewport grows — which lands in the PNG as the w92 blur placeholder. Asking
 * for them and waiting on `decode()` costs a second and is the difference
 * between evidence of the layout and evidence of the network.
 *
 * Shared by both harnesses because it was written twice and only one copy was
 * right: `decode()` on an image whose request has not started rejects with
 * `InvalidStateError`, so a bare `decode().catch()` returned immediately and
 * photographed the placeholder it was meant to wait for. One implementation,
 * and the load/error listeners are why it is this one.
 */
export async function settleImages(page) {
  await page.evaluate(async () => {
    const images = [...document.images];
    for (const image of images) {
      if (image.loading === "lazy") image.loading = "eager";
    }
    await Promise.all(
      images.map((image) =>
        image.complete
          ? image.decode().catch(() => {})
          : new Promise((resolve) => {
              image.addEventListener("load", resolve, { once: true });
              image.addEventListener("error", resolve, { once: true });
            }).then(() => image.decode().catch(() => {})),
      ),
    );
  });
}