<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import { icon } from '@/shared/view/icon';

  interface Props {
    label: string;
    text: () => string;
    refused: (error: unknown) => void;
    class?: ClassValue;
  }

  const { label, text, refused, class: cls }: Props = $props();

  const COPIED_MS = 1500;
  let copied = $state(false);
  let reset: number | undefined;

  $effect(() => () => window.clearTimeout(reset));

  function copy(): void {
    void navigator.clipboard.writeText(text()).then(() => {
      copied = true;
      window.clearTimeout(reset);
      reset = window.setTimeout(() => (copied = false), COPIED_MS);
    }, refused);
  }
</script>

<button
  type="button"
  class={['vicher-icon-action', 'clickable-icon', cls, { 'is-copied': copied }]}
  aria-label={label}
  onclick={copy}
  {@attach icon(copied ? 'check' : 'copy')}
></button>
