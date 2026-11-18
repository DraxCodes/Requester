import { describe, expect, it } from "vitest";
import { parseArgs } from "../scripts/notify.mjs";

/**
 * These exist because of a real failure: `npm run notify -- "msg" --image x.png`
 * made npm treat `--image` as its own config flag and drop it, so the PNG path
 * arrived as part of the message and the screenshot was silently not attached.
 * The positional form is what the docs now use, and it is what this pins.
 */
describe("notify argument parsing", () => {
  it("takes the message and the image positionally, as npm run passes them", () => {
    expect(parseArgs(["Poster wall renders artwork", "docs/evidence/wall.png"])).toEqual({
      message: "Poster wall renders artwork",
      image: "docs/evidence/wall.png",
    });
  });

  it("sends a message with no image", () => {
    expect(parseArgs(["Task 3 started"])).toEqual({ message: "Task 3 started", image: null });
  });

  it("still accepts --image for direct node invocation", () => {
    expect(parseArgs(["msg", "--image", "a.png"])).toEqual({ message: "msg", image: "a.png" });
  });

  it("is empty when given nothing, so the caller can refuse", () => {
    expect(parseArgs([])).toEqual({ message: "", image: null });
  });

  it("trims the message but keeps the path untouched", () => {
    expect(parseArgs(["  spaced  ", " a b.png "])).toEqual({ message: "spaced", image: " a b.png " });
  });
});