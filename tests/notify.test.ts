import { describe, expect, it } from "vitest";
import { parseArgs, pickNewestDesktop } from "../scripts/notify.mjs";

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

  it("leaves the image unset when none is given, so main can supply the default", () => {
    expect(parseArgs(["Task 3 started"])).toEqual({ message: "Task 3 started", image: null });
  });

  it("still accepts --image for direct node invocation", () => {
    expect(parseArgs(["msg", "--image", "a.png"])).toEqual({ message: "msg", image: "a.png" });
  });

  it("passes `none` through as the opt-out, which main reads as send text only", () => {
    expect(parseArgs(["backend change", "none"])).toEqual({ message: "backend change", image: "none" });
  });

  it("refuses unknown options instead of posting them as the message", () => {
    // Before this, `npm run notify -- --help` posted the literal text "--help".
    expect(parseArgs(["--bogus"])).toEqual({ unknown: "--bogus" });
    expect(parseArgs(["msg", "--verbose"])).toEqual({ unknown: "--verbose" });
  });

  it("answers --help and -h without needing a webhook", () => {
    expect(parseArgs(["--help"])).toEqual({ help: true });
    expect(parseArgs(["-h"])).toEqual({ help: true });
  });

  it("is empty when given nothing, so the caller can refuse", () => {
    expect(parseArgs([])).toEqual({ message: "", image: null });
  });

  it("trims the message but keeps the path untouched", () => {
    expect(parseArgs(["  spaced  ", " a b.png "])).toEqual({ message: "spaced", image: " a b.png " });
  });
});

/**
 * Pings used to carry the 375-wide capture, which reads as a phone column in a
 * chat window. Desktop renders are the 900-wide ones, so the default has to skip
 * the mobile files rather than take whichever screenshot happens to be newest.
 */
describe("choosing the default screenshot", () => {
  it("takes the newest desktop render", () => {
    expect(
      pickNewestDesktop([
        { name: "empty-900-dark.png", modifiedMs: 200 },
        { name: "empty-900-light.png", modifiedMs: 100 },
        { name: "empty-375-dark.png", modifiedMs: 300 },
      ]),
    ).toBe("empty-900-dark.png");
  });

  it("never falls back to a mobile render, even when it is the only screenshot", () => {
    expect(pickNewestDesktop([{ name: "empty-375-dark.png", modifiedMs: 300 }])).toBeNull();
  });

  it("ignores non-png entries and returns null when there is nothing to send", () => {
    expect(pickNewestDesktop([])).toBeNull();
    expect(pickNewestDesktop([{ name: "capture.md", modifiedMs: 1 }])).toBeNull();
  });

  it("prefers dark when capture wrote both themes in the same second", () => {
    // `npm run capture` writes light and dark milliseconds apart, so mtime alone
    // made the attached theme arbitrary. Dark is the default theme.
    const sameTick = [
      { name: "empty-900-light.png", modifiedMs: 1000 },
      { name: "empty-900-dark.png", modifiedMs: 1000 },
    ];
    expect(pickNewestDesktop(sameTick)).toBe("empty-900-dark.png");
    expect(pickNewestDesktop([...sameTick].reverse())).toBe("empty-900-dark.png");
  });

  it("accepts a desktop render whose name has more than one token after the width", () => {
    // The docs promise `*-900-*.png`; the old matcher only took `-900-<letters>`.
    expect(
      pickNewestDesktop([
        { name: "empty-900-dark.png", modifiedMs: 100 },
        { name: "wall-900-dark-v2.png", modifiedMs: 200 },
      ]),
    ).toBe("wall-900-dark-v2.png");
  });
});