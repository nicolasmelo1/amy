---
"@amykit/core": minor
"@amykit/cli": minor
---

**A diagram is written as it is read: the core gains `writeDiagram`, and `amy workflow export --yaml` prints the shape as data.**

`writeDiagram` turns a `Diagram` back into Mermaid for the subset the reader accepts: a state the edit removed takes its lines with it, an edge the edit added is drawn, and every line amy does not read — front matter, comments, `classDef`, classes of somebody else's, notes — is carried from the text the diagram was read from and put back where it stood. It refuses, naming it, a state name the subset could not draw, a reserved word, a description carrying a double quote or a newline, and a label on two lines or with a space at either edge, so an editor never writes a file the reader would refuse. The printed view exists only as that output: no file is written, `workflow.mmd` stays the only authored topology, and `export --yaml` prints states with their labels and classes, the initial and terminal states, every transition with its prose label or the event it names, calls, forks and an `about` block of the workflow's name, ports, phases and brief sections.
