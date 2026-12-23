import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8');
const cfg = readFileSync(new URL('../../../tailwind.config.ts', import.meta.url), 'utf8');
const light = css.slice(css.indexOf(':root {'), css.indexOf('  .dark {'));
const dark = css.slice(css.indexOf('  .dark {'), css.indexOf(':root[data-font="atkinson"]'));
const hex = (block, key) => { const match=block.match(new RegExp(`--${key}:\\s*(#[0-9a-fA-F]{6})`)); assert(match,key); return match[1]; };
const luminance = value => value.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
const contrast = (a,b) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
test('red, gold, green and blue text tokens meet normal-text contrast on all base surfaces in both themes',()=>{
 for (const [theme,block] of [['light',light],['dark',dark]]) for (const color of ['text-red','text-gold','text-green','text-blue']) for (const bg of ['bg-primary','bg-secondary','bg-tertiary','bg-elevated']) assert(contrast(hex(block,color),hex(block,bg))>=4.5,`${theme}: ${color} against ${bg}`);
});
test('semantic red, gold and green badges meet contrast with their own tinted backgrounds',()=>{
 for (const block of [light,dark]) for (const [color,bg] of [['text-red','brand-red-dim'],['text-gold','accent-gold-dim'],['text-green','green-dim']]) assert(contrast(hex(block,color),hex(block,bg))>=4.5,`${color} against ${bg}`);
});
test('info badges meet contrast on blue tinted base surfaces',()=>{
 const mix=(a,b,t)=>'#'+a.slice(1).match(/../g).map((v,i)=>Math.round(parseInt(v,16)*(1-t)+parseInt(b.slice(1).match(/../g)[i],16)*t).toString(16).padStart(2,'0')).join('');
 for (const block of [light,dark]) for(const bg of ['bg-primary','bg-secondary','bg-tertiary','bg-elevated']) assert(contrast(hex(block,'text-blue'),mix(hex(block,bg),hex(block,'brand-blue'),.1))>=4.5,bg);
});
test('semantic text colors stay separate from brand fill colors',()=>{
 assert(cfg.includes("'brand-red': 'rgb(var(--text-red-rgb) / <alpha-value>)'")); assert(cfg.includes("'accent-gold': 'rgb(var(--text-gold-rgb) / <alpha-value>)'")); assert(cfg.includes("'brand-red': 'rgb(var(--brand-red-rgb) / <alpha-value>)'")); assert(cfg.includes("'accent-gold': 'rgb(var(--accent-gold-rgb) / <alpha-value>)'"));
});
test('client site no longer fabricates sample documents or contact',()=>{
 const site=readFileSync(new URL('../../app/client/sites/[id]/page.tsx', import.meta.url),'utf8'); assert(!site.includes('Site_Safety_Plan_v2.pdf')); assert(!site.includes('MDF_Rack_Layout_Final.pdf')); assert(!site.includes("contact: 'Site Manager'")); assert(site.includes('No site documents available'));
});
test('filled semantic controls use legible foregrounds in both themes',()=>{
 for(const block of [light,dark]) for(const [fg,bg] of [['on-positive','text-green'],['on-warning','accent-gold'],['on-problem','text-red']]) assert(contrast(hex(block,fg),hex(block,bg))>=4.5,fg);
});
