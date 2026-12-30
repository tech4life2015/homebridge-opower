/** Just enough HTML reading for login pages. */

export interface Form {
  action: string | null;
  /** What a browser would submit, by name. */
  inputs: Record<string, string>;
  hidden: Record<string, string>;
  hasPassword: boolean;
}

/** A character for a numeric entity, or the replacement character when the number is not one. */
function codePoint(value: number): string {
  return Number.isInteger(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '\uFFFD';
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => codePoint(Number(decimal)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Attributes of one tag, names in lower case. */
export function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  const body = tag.replace(/^<\s*[\w-]+/, '').replace(/\/?>$/, '');
  for (const match of body.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    result[match[1]!.toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

/** Every form on a page with the fields a browser would send. */
export function parseForms(html: string): Form[] {
  const forms: Form[] = [];
  for (const match of html.matchAll(/<form\b[^>]*>([\s\S]*?)(?:<\/form>|$)/gi)) {
    const open = match[0].match(/^<form\b[^>]*>/i)![0];
    const form: Form = { action: attributes(open).action ?? null, inputs: {}, hidden: {}, hasPassword: false };
    let submitSeen = false;
    for (const input of match[1]!.matchAll(/<input\b[^>]*>/gi)) {
      const attrs = attributes(input[0]);
      const type = (attrs.type ?? 'text').toLowerCase();
      if (type === 'password') {
        form.hasPassword = true;
      }
      if (!attrs.name || ['button', 'reset', 'image'].includes(type)) {
        continue;
      }
      if (['checkbox', 'radio'].includes(type) && !('checked' in attrs)) {
        continue;
      }
      if (type === 'submit') {
        if (submitSeen) {
          continue;
        }
        submitSeen = true;
      }
      form.inputs[attrs.name] = attrs.value ?? '';
      if (type === 'hidden') {
        form.hidden[attrs.name] = attrs.value ?? '';
      }
    }
    forms.push(form);
  }
  return forms;
}

/** The first match of a pattern inside an inline script, or undefined. */
export function findInScripts(html: string, pattern: RegExp): RegExpMatchArray | undefined {
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(script[1]!)) {
      continue;
    }
    const match = script[2]!.match(pattern);
    if (match) {
      return match;
    }
  }
  return undefined;
}

/** Resolve a form's action against the page it came from, and refuse to leave the expected site. */
export function formTarget(action: string | null, page: string, allowedHost: (host: string) => boolean, what: string): string {
  const target = new URL(action || page, page);
  if (target.protocol !== 'https:' || !allowedHost(target.hostname)) {
    throw new Error(`${what} sends the sign-in to an unexpected site (${target.hostname})`);
  }
  return target.href;
}
