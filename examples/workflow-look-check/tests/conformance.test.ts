import { describe, expect, it } from "vitest";
import { conformance } from "@amykit/workflow-testkit";
import { mounted, walk } from "./mounted.js";

/**
 * One world per outcome the binding can leave on. The record's id names the
 * baseline, and the scripted runner answers for that baseline, so the plugin's
 * own operation runs and its schema validates what a browser would have said.
 */
const worlds = [
  { name: "a look that did not move", workId: "identical" },
  { name: "a look that moved within the tolerance", workId: "tolerated" },
  { name: "a look that moved past the tolerance", workId: "regression" },
  { name: "a look whose design is another size", workId: "sizes" },
  { name: "a page the browser could not read", workId: "unreadable" },
];

describe("look-check walks every outcome the binding declares", () => {
  it("finds nothing wrong, with no browser and no model", async () => {
    const { workflow, runtime } = await mounted();
    const findings = await conformance(workflow, {
      runtime: () => runtime,
      worlds,
      everyEdge: true,
    });

    expect(findings).toEqual([]);
  });

  it("ships an identical look and hands back one that never stopped moving", async () => {
    const { workflow, runtime } = await mounted();

    const shipped = await walk({ workflow, runtime }, "identical");
    const handedBack = await walk({ workflow, runtime }, "regression");

    expect(shipped.record.state).toBe("SHIPPED");
    expect(shipped.looks.map((look) => look.plan.kind)).toEqual(["act", "advance"]);
    expect(handedBack.record.state).toBe("UNSUPPORTED");
    expect(handedBack.looks.filter((look) => look.from === "FIXES")).toHaveLength(3);
  });
});
