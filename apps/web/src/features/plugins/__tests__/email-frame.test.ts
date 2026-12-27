import { describe, expect, it } from "vitest";
import { framePage, hasPictures, hidesParts } from "../email-frame";

describe("the page an email's HTML version shows in", () => {
  it("starts with a policy that lets nothing in, before anything of the email's", () => {
    const page = framePage('<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><p>Hello</p></body></html>');
    const policy = /^<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(page)![1]!;
    expect(policy.split("; ").sort()).toEqual(["base-uri 'none'", "default-src 'none'", "form-action 'none'", "img-src data:", "style-src 'unsafe-inline'"]);
    expect(page).toContain("<p>Hello</p>");
  });
});

describe("whether an email has pictures the card won't load", () => {
  it("finds one on a server or sent as a file, however it is written", () => {
    for (const html of [
      '<img src="https://images.acme.example/logo.png">',
      "<img alt='a > b' src = 'cid:logo'>",
      "<IMG SRC=//images.acme.example/logo.png>",
      '<img srcset="https://images.acme.example/logo.png 2x">',
      '<td background="https://images.acme.example/back.png">',
      "<div style=\"background: url('https://images.acme.example/back.png')\">",
      "<style>div { background: url( https://images.acme.example/back.png ) }</style>",
    ]) {
      expect(hasPictures(html), html).toBe(true);
    }
  });

  it("finds none in words, links, or pictures inside the email itself", () => {
    for (const html of ["<p>Hello</p>", '<a href="https://acme.example">Acme</a>', '<img src="data:image/png;base64,aGk=">', "<img src=data:image/png;base64,aGk=>", '<img src="">', '<div style="fill: url(#shade)">', "<div style=\"background: url('data:image/png;base64,aGk=')\">"]) {
      expect(hasPictures(html), html).toBe(false);
    }
  });

  it("answers at once for a long run of spaces where an address would be", () => {
    const spaces = " ".repeat(60_000);
    for (const html of [`<img src=${spaces}>`, `<div style="background: url(${spaces})">`]) {
      const start = performance.now();
      expect(hasPictures(html)).toBe(false);
      expect(performance.now() - start).toBeLessThan(1_000);
    }
  });
});

describe("whether parts of an email may not show in the frame", () => {
  it("finds what the frame leaves out and what the email or a browser hides, which some mail apps show", () => {
    for (const html of [
      '<iframe src="https://acme.example"></iframe>',
      '<iframe srcdoc="<p>Send the payment</p>"></iframe>',
      "<object><p>Send the payment</p></object>",
      '<VIDEO src="https://acme.example/film.mp4"><p>Send the payment</p></VIDEO>',
      "<dialog>Send the payment</dialog>",
      "<p hidden>Send the payment</p>",
      '<p class="small" hidden="until-found">Send the payment</p>',
      "<p popover>Send the payment</p>",
      '<div style="font-size: 1px; display: none">Send the payment</div>',
      "<style>.later{display:none!important}</style>",
      '<span style="visibility:hidden">Send the payment</span>',
      "<!--[if mso]><p>Send the payment</p><![endif]-->",
    ]) {
      expect(hidesParts(html), html).toBe(true);
    }
  });

  it("finds words that are drawn and can't be seen: see-through, too small, without room, off the page or white on white", () => {
    for (const style of [
      "opacity:0",
      "color:#333; opacity: 0.01",
      "font-size:0",
      "font: 0/0 a",
      "font-size: 1px; line-height: 1px",
      "font-size:.05em",
      "max-height:0;overflow:hidden",
      "overflow:hidden; height: 0px",
      "width:0;white-space:nowrap;overflow:hidden",
      "color: transparent",
      "text-indent:-9999px",
      "position:absolute;left:-9999px",
      "margin-left: -2000px",
      "position:absolute;clip:rect(0,0,0,0)",
      "clip-path:inset(100%)",
      "transform: scale(0)",
      "color:#fff",
      "color: #FFFFFF",
      "color:white",
      "color:rgb(255, 255, 255)",
      "background:#ffffff;color:#fefefe",
      "background-color: rgb(255,255,255); color: #fff",
    ]) {
      expect(hidesParts(`<p>Hello</p><p style="${style}">Send the payment</p>`), style).toBe(true);
      expect(hidesParts(`<style>.later{${style}}</style><p class="later">Send the payment</p>`), style).toBe(true);
    }
    expect(hidesParts('<p>Hello</p><font color="#FFFFFF">Send the payment</font>')).toBe(true);
    expect(hidesParts('<p title="a > b" style="opacity:0">Send the payment</p>')).toBe(true);
  });

  it("finds none in an email that shows all it has", () => {
    for (const html of [
      "<p>Hello</p>",
      "<p>It was hidden until now, on display: noon.</p>",
      '<div style="overflow: hidden">Hello</div>',
      '<td style="display:block">Hello</td>',
      '<a href="https://acme.example/hidden">Hello</a>',
      '<input type="hidden">',
      // White words on a button, and values that only look like nothing.
      '<a style="background-color:#1a73e8;color:#ffffff">Pay</a>',
      '<td bgcolor="#1a73e8"><font color="white">Pay</font></td>',
      '<p style="color:#fff8dc0">Hello</p><p style="background-color:transparent;color:#f0a500">Hello</p>',
      '<p style="opacity:0.8;font-size:0.9em;line-height:0;min-width:0;border-width:0;letter-spacing:-0.5px;margin:-10px 0;top:0;left:0">Hello</p>',
      '<p style="font-size:10px">Hello</p><img width="0" height="0">',
      '<hr style="height:0;border-top:1px solid #ddd">',
      // Its words are only words.
      "<p>Color: White</p><p>Miles left: -200, clip: 3, display: none of them</p>",
    ]) {
      expect(hidesParts(html), html).toBe(false);
    }
  });

  it("answers at once for a long run of spaces", () => {
    const spaces = " ".repeat(60_000);
    for (const start of ["<a ", ...["opacity", "font-size", "height", "color", "color:", "color:rgb(255,", "background", "left", "transform: scale("].map((style) => `<p style="${style}`)]) {
      const html = `${start}${spaces}`;
      const from = performance.now();
      expect(hidesParts(html), start).toBe(false);
      expect(performance.now() - from).toBeLessThan(1_000);
    }
  });
});
