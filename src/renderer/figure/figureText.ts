import { mapMath } from '@/renderer/figure/figureTex';

const HREF = /\\href\s*\{[^}]*\}\s*\{([^}]*)\}/g;
const MARKUP_CHAR = /[*_`$\\[\]<>#|~!&]/;
const BLOCK_MARKER = /^\s*([-+>]|\d+[.)])\s/;

export const isPlain = (text: string): boolean => !MARKUP_CHAR.test(text) && !BLOCK_MARKER.test(text);

/** A figure string without anything that links or fetches: links and images become their text, embeds and raw HTML go. */
export function unlinkFigureText(markdown: string): string {
  return mapMath(
    markdown,
    (math) => math.replace(HREF, '$1'),
    (text) => text
      .replace(/!\[\[[^\]]*\]\]/g, '')
      .replace(/\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, target: string, shown: string) => shown || target)
      .replace(/!\[/g, '[')
      .replace(/^[ \t>*+\-\d.)]*\[[^\]]+\]:\s*\S+(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm, '')
      .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
      .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
      .replace(/<\/?[A-Za-z][^>]*>/g, '')
      .replace(HREF, '$1'),
  );
}
