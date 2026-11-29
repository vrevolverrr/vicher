/**
 * @vitest-environment jsdom
 */
import type { Mock } from 'vitest';
import { readFileSync } from 'fs';
import { renderMath } from 'obsidian';
import * as path from 'path';
import type * as Pele from 'pele';

import { diagramMath } from '@/renderer/mermaid/obsidian/diagramMath';

vi.mock('obsidian', () => ({ renderMath: vi.fn(), finishRenderMath: vi.fn(async () => undefined) }));

// Pele is ESM only; the global build is the script Obsidian ships and Vicher loads.
// The script is strict, so its top-level `var pele` stays local to eval; a script tag would make it global.
window.eval(`${readFileSync(path.join(process.cwd(), 'node_modules/pele/dist/pele.global.js'), 'utf8')};window.pele = pele;`);
const { render } = (window as unknown as { pele: typeof Pele }).pele;

const FORMULA = '<mjx-container class="MathJax" jax="CHTML"><mjx-math class="TEX-N"><mjx-mi><mjx-c class="mjx-c1D465">x</mjx-c></mjx-mi></mjx-math></mjx-container>';

/** jsdom does no layout, so the formula's measured box is set by hand. */
function drawsFormulaAs(width: number, height: number): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width, height } as DOMRect);
  (renderMath as Mock).mockImplementation(() => {
    const holder = document.createElement('div');
    holder.innerHTML = FORMULA;
    return holder.firstElementChild;
  });
}

beforeEach(() => {
  // jsdom has no canvas, so Pele measures label text with its own estimate.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  (renderMath as Mock).mockReset();
  document.body.replaceChildren();
});

describe('diagramMath', () => {
  it('hands Pele the formula as sized HTML', () => {
    drawsFormulaAs(30, 14);

    const markup = diagramMath('x^2', 14);

    expect(markup).toMatchObject({ width: 30, height: 14, html: expect.stringContaining('<mjx-c class="mjx-c1D465">x</mjx-c>') });
  });

  it('draws the formula at the label font size, and leaves nothing in the page', () => {
    drawsFormulaAs(30, 14);
    let fontSize = '';
    (renderMath as Mock).mockImplementation(() => {
      fontSize = document.body.querySelector('div')!.style.fontSize;
      const holder = document.createElement('div');
      holder.innerHTML = FORMULA;
      return holder.firstElementChild;
    });

    diagramMath('x^2', 18);

    expect(fontSize).toBe('18px');
    expect(document.body.children).toHaveLength(0);
  });

  function draws(html: string): void {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 30, height: 14 } as DOMRect);
    (renderMath as Mock).mockImplementation(() => {
      const holder = document.createElement('div');
      holder.innerHTML = `<mjx-container class="MathJax" jax="CHTML">${html}</mjx-container>`;
      return holder.firstElementChild;
    });
  }

  it.each([
    ['a link', '<mjx-math><a href="https://example.com"><mjx-mi>x</mjx-mi></a></mjx-math>'],
    ['a script', '<mjx-math><script>alert(1)</script></mjx-math>'],
    ['an image', '<mjx-math><img src="https://example.com/x.png"></mjx-math>'],
    ['a style element', '<mjx-math><style>mjx-mi { background: url(https://example.com/x) }</style></mjx-math>'],
    ['a fetch in a style', '<mjx-math style="background: url(https://example.com/x)"><mjx-mi>x</mjx-mi></mjx-math>'],
    ['a fixed box', '<mjx-math style="position: fixed; inset: 0"><mjx-mi>x</mjx-mi></mjx-math>'],
    ['a fetch through image-set', '<mjx-math style="background-image: image-set(&quot;https://example.com/x&quot; 1x)"><mjx-mi>x</mjx-mi></mjx-math>'],
    ['an escaped url', '<mjx-math style="background: u\\72l(https://example.com/x)"><mjx-mi>x</mjx-mi></mjx-math>'],
    ['a sticky box written with a comment', '<mjx-math style="position:/**/sticky"><mjx-mi>x</mjx-mi></mjx-math>'],
  ])('leaves the span as text when the formula carries %s', (_, html) => {
    draws(html);

    expect(diagramMath('\\href{https://example.com}{x}', 14)).toBeNull();
  });

  it('drops event handlers, ids and classes that are not MathJax\'s own, and keeps its layout', () => {
    draws('<mjx-math id="app-header" class="TEX-N evil" style="vertical-align: -0.284em" onclick="alert(1)"><mjx-mi><mjx-c class="mjx-c1D465">x</mjx-c></mjx-mi></mjx-math>');

    const { html } = diagramMath('x', 14) as { html: string };

    expect(html).toContain('class="TEX-N"');
    expect(html).toContain('style="vertical-align: -0.284em"');
    expect(html).toContain('class="mjx-c1D465"');
    expect(html).not.toMatch(/evil|onclick|app-header/);
  });

  it('leaves the span as text when the formula has no size or the engine fails', () => {
    drawsFormulaAs(0, 0);
    expect(diagramMath('x^2', 14)).toBeNull();

    (renderMath as Mock).mockImplementation(() => {
      throw new Error('MathJax is not loaded');
    });
    expect(diagramMath('x^2', 14)).toBeNull();
    expect(document.body.children).toHaveLength(0);
  });
});

describe('a diagram drawn by Pele with diagramMath', () => {
  it('shows the formula in a label and no dollar signs', () => {
    drawsFormulaAs(30, 14);

    const { svg } = render('flowchart LR\n  A["Variance $$\\sigma^2$$"] --> B[Next]', { math: diagramMath });

    expect(svg).toContain('<mjx-c class="mjx-c1D465">x</mjx-c>');
    expect(svg).not.toContain('$$');
  });
});
