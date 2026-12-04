import { advance, attemptsIn } from "@amykit/core";
import { LookRecord } from "./record.js";

/**
 * The two states a person wrote by hand. `REVIEW` is somebody accepting a
 * difference the classifier called tolerable; `FIXES` is the loop that stops
 * measuring once three measures have followed two rounds of fixing.
 */
export const decide = {
  REVIEW: () => advance("SHIPPED", "a person looked at the difference and accepted it"),
  FIXES: (record: LookRecord) =>
    attemptsIn(record, "MEASURED") >= 3
      ? advance("UNSUPPORTED", "three measures and two rounds of fixing changed nothing, so the look is handed back")
      : advance("MEASURED", "the page was fixed, so it is measured again"),
};
