# Benchmarks

Measurement scripts for Vicher, never bundled into the plugin.

## Figure bench (`figure/`)

Stress-tests how the renderer draws figures. It plays hand-written stress fixtures (`fixtures/stress/`, one program per file), the figures of Vicher's scripted demos (`src/chat/obsidian/playVisualsDemo.ts`, `playLayoutDemo.ts`) and the replies the figure eval saves in `eval/figure/generated/`.

It builds the plugin into a throwaway vault, opens it in a second Obsidian window through the Obsidian CLI, and plays each fixture through the chat. At each pane width and theme it measures every sampled step and both ends of every slider, and checks the layout (`figure/checks.ts`). 3D `Plot`s are also checked from their geometry without a window (`figure/scene3Checks.ts`), and for frame times while turning, at full speed and on a CPU slowed 4×.

```bash
npm run bench:figures -- [--source=stress,demo,generated] [--only=text] [--widths=320,480,720] [--themes=light,dark] [--update] [--keep]
```

A full run takes about 50 minutes. Use `--only=<text>`, which runs just the fixtures whose id contains the text, while iterating.

Obsidian must be running with its command line interface on (Settings → General → Command line interface). The bench window floats on top while it runs, without taking focus. Results go to promptfoo (`npx promptfoo view`: a row per fixture, a column per theme and width, a metric per check) and to `out/<time>/`: `contact.html` shows each fixture's shots side by side, and `report.json` has every measured state. The rules for driving Obsidian from a script are in [docs/testing.md](../docs/testing.md).

Invariant checks are the gate. Goldens (`golden/<source>/`, the text geometry of every stress and demo state that passed) are a regression guard only, never taken for a state that fails a check; `--update` rewrites them.

Figure programs are model-written code. Outside the window each runs in its own Node process with no environment variables and Node's permission model on (`--permission`): it cannot read or write files or start processes, but Node 22 does not restrict the network. Inside the window they run in Vicher's own sandboxed worker, as in the plugin. Review changes to `fixtures/` as you would review code.
