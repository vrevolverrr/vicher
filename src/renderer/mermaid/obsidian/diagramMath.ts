import { finishRenderMath, renderMath } from 'obsidian';
import type { MathResolver } from 'pele';

const ATTRIBUTES = new Set(['class', 'style', 'size', 'jax', 'display', 'justify', 'space', 'overflow', 'width', 'breakable', 'variant']);
const OWN_CLASS = /^(mjx-|MJX-|TEX-|MathJax)/;
const FETCH_FREE_FUNCTION = /^(rgba?|hsla?|calc|scale[xy]?|translate[xy]?|rotate|skew[xy]?|matrix)$/i;

function safeStyle(value: string): boolean {
  if (/\\|\/\*/.test(value) || /position\s*:\s*(fixed|sticky)/i.test(value)) return false;
  return [...value.matchAll(/([\w-]*)\s*\(/g)].every(([, name]) => FETCH_FREE_FUNCTION.test(name));
}

/**
 * Pele puts this markup into the diagram as written, and the formula comes from model output, whose TeX can ask
 * MathJax for links, styles and classes.
 */
function reduceToFormula(root: Element): boolean {
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (!el.localName.startsWith('mjx-')) return false;
    for (const { name, value } of Array.from(el.attributes)) {
      if (!ATTRIBUTES.has(name)) el.removeAttribute(name);
      else if (name === 'style' && !safeStyle(value)) return false;
      else if (name === 'class') el.setAttribute('class', value.split(/\s+/).filter((token) => OWN_CLASS.test(token)).join(' '));
    }
  }
  return true;
}

/**
 * Draws a `$$...$$` span of a diagram label with Obsidian's own maths renderer, whose MathJax writes HTML (CHTML),
 * not SVG. Pele lays the diagram out synchronously and needs each formula's size first, so the formula is drawn off
 * screen and measured there. `null` leaves the span as text.
 */
export const diagramMath: MathResolver = (tex, size) => {
  const holder = document.body.createDiv();
  Object.assign(holder.style, { position: 'absolute', visibility: 'hidden', fontSize: `${size}px` });
  try {
    const formula = renderMath(tex, false);
    holder.append(formula);
    const { width, height } = formula.getBoundingClientRect();
    if (!width || !height || !reduceToFormula(formula)) return null;
    void finishRenderMath();
    return { html: formula.outerHTML, width, height };
  } catch {
    return null;
  } finally {
    holder.remove();
  }
};
