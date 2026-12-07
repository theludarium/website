// Makes every outbound link on the built site open in a new tab (Levi's call, 2026-12-07).
// Runs after the build and after the tools are copied in, so it covers articles, pages,
// components and the tool apps alike. Any <a href="http..."> to a host outside
// theludarium.com (subdomains count as ours) gets target="_blank" and rel="noopener",
// keeping any rel it already has (such as "sponsored"). Links that already set a target
// are left alone. <script> and <style> blocks are skipped. Links that pages build in the
// browser are handled by the same rule in /ott.js.
//
//   node scripts/outbound-links.mjs [dir]     default dir: dist
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] ?? 'dist';
const OURS = /(^|\.)theludarium\.com$/i;

const fixTag = (tag) => {
  const href = tag.match(/\shref\s*=\s*(["'])(.*?)\1/i)?.[2];
  if (!href || !/^https?:\/\//i.test(href) || /\starget\s*=/i.test(tag)) return tag;
  let host;
  try { host = new URL(href.replace(/&amp;/g, '&')).hostname; } catch { return tag; }
  if (OURS.test(host)) return tag;
  const end = tag.endsWith('/>') ? '/>' : '>';
  let body = tag.slice(0, -end.length);
  const rel = body.match(/\srel\s*=\s*(["'])(.*?)\1/i);
  if (rel) {
    const words = rel[2].split(/\s+/).filter(Boolean);
    if (!words.includes('noopener')) body = body.replace(rel[0], ` rel=${rel[1]}${[...words, 'noopener'].join(' ')}${rel[1]}`);
  } else body += ' rel="noopener"';
  return `${body} target="_blank"${end}`;
};

const fixHtml = (html) =>
  html
    .split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/i)
    .map((part, i) => (i % 2 ? part : part.replace(/<a\b[^>]*>/gi, fixTag)))
    .join('');

let files = 0, changed = 0, links = 0;
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      files++;
      const before = fs.readFileSync(p, 'utf8');
      const after = fixHtml(before);
      if (after !== before) {
        changed++;
        links += (after.match(/target="_blank"/g) || []).length - (before.match(/target="_blank"/g) || []).length;
        fs.writeFileSync(p, after);
      }
    }
  }
};
walk(root);
console.log(`outbound-links: ${links} links set to open in a new tab across ${changed} of ${files} pages`);
