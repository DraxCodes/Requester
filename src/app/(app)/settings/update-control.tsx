"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { checkUpdate } from "./actions";

/**
 * The one control the Update row can offer.
 *
 * There is deliberately no state of its own: the action revalidates the page
 * and the server-rendered line is the answer, so the sentence cannot disagree
 * with the stamp. It is rendered only in states where a check can run, which
 * keeps "no source" and "no version number" from showing a dead button.
 */
function CheckButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="ghost" size="sm" disabled={pending}>
      {pending ? "Checking…" : "Check now"}
    </Button>
  );
}

export function UpdateControl() {
  return (
    <form action={checkUpdate} className="inline">
      <CheckButton />
    </form>
  );
}