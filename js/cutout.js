/* FGTA cutout — takes the background out of a player picture, in the browser.

   Used twice: the command centre runs it when a picture is uploaded (or on
   "Make hologram") and stores the result as the player's `holo` picture, so
   visitors download nothing extra; the public site runs it only for a
   picture that has no stored cutout yet, on desktop, and keeps the result in
   localStorage so it happens once per browser.

   The model is MediaPipe's multiclass selfie segmenter (background / hair /
   body / face / clothes / other). Everything here loads on first use from a
   CDN: ~9 MB of wasm and ~16 MB of model, which is why the public site only
   reaches for it as a fallback. Any failure resolves to null and the caller
   keeps the original picture. */
"use strict";
const FGTA_CUT = (() => {
  const VER = "0.10.14";
  const BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + VER;
  const MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";
  let seg = null, queue = Promise.resolve();

  function segmenter(){
    if(seg) return seg;
    seg = (async () => {
      const v = await import(BASE + "/vision_bundle.mjs");
      const files = await v.FilesetResolver.forVisionTasks(BASE + "/wasm");
      const opts = d => ({baseOptions:{modelAssetPath:MODEL, delegate:d}, runningMode:"IMAGE", outputCategoryMask:false, outputConfidenceMasks:true});
      try{ return await v.ImageSegmenter.createFromOptions(files, opts("GPU")); }
      catch(e){ return v.ImageSegmenter.createFromOptions(files, opts("CPU")); }
    })();
    seg.catch(() => { seg = null; });
    return seg;
  }
  function loadImg(src){
    return new Promise((ok, no) => {
      const img = new Image(); img.crossOrigin = "anonymous"; img.decoding = "async";
      img.onload = () => ok(img); img.onerror = () => no(new Error("image " + src)); img.src = src;
    });
  }
  /* person alpha, 0..1 per pixel, the size of the picture */
  async function alphaOf(img){
    const s = await segmenter();
    const res = s.segment(img);
    const ms = res.confidenceMasks || [];
    try{
      const bg = ms[0], w = bg.width, h = bg.height, f = bg.getAsFloat32Array(), out = new Float32Array(w * h);
      /* one mask = person confidence; several = class 0 is background */
      for(let i = 0; i < out.length; i++) out[i] = ms.length === 1 ? f[i] : 1 - f[i];
      return {a:out, w, h};
    } finally { ms.forEach(m => m.close && m.close()); res.close && res.close(); }
  }
  /* -> a WebP (alpha kept), cropped to the person with a little room, or null */
  async function cut(src, maxSide){
    const run = async () => {
      const img = await loadImg(src);
      const {a, w, h} = await alphaOf(img);
      /* a firmer edge: everything under 0.35 goes, over 0.65 stays */
      const m = document.createElement("canvas"); m.width = w; m.height = h;
      const mx = m.getContext("2d"), md = mx.createImageData(w, h);
      let x0 = w, y0 = h, x1 = -1, y1 = -1, kept = 0;
      for(let y = 0, i = 0; y < h; y++) for(let x = 0; x < w; x++, i++){
        const t = Math.min(1, Math.max(0, (a[i] - .35) / .3)), v = t * t * (3 - 2 * t);
        md.data[i * 4 + 3] = Math.round(v * 255);
        if(v > .5){ kept++; if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; }
      }
      const share = kept / (w * h);
      if(share < .02 || share > .97) return null;          // found nobody, or found only person: leave it alone
      mx.putImageData(md, 0, 0);
      /* the picture through the mask (a touch of blur softens the 256px model's stair-steps) */
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const cx = c.getContext("2d");
      cx.filter = "blur(" + Math.max(1, Math.round(Math.max(w, h) / 400)) + "px)"; cx.drawImage(m, 0, 0); cx.filter = "none";
      cx.globalCompositeOperation = "source-in"; cx.drawImage(img, 0, 0, w, h);
      /* crop to the person: room around them, none wasted below the feet */
      const pad = Math.round(Math.max(x1 - x0, y1 - y0) * .06);
      const bx = Math.max(0, x0 - pad), by = Math.max(0, y0 - pad), bw = Math.min(w, x1 + pad) - bx, bh = Math.min(h, y1 + Math.round(pad / 3)) - by;
      const k = Math.min(1, (maxSide || 640) / Math.max(bw, bh));
      const o = document.createElement("canvas"); o.width = Math.round(bw * k); o.height = Math.round(bh * k);
      o.getContext("2d").drawImage(c, bx, by, bw, bh, 0, 0, o.width, o.height);
      return new Promise(r => o.toBlob(b => r(b && b.type === "image/webp" ? b : null), "image/webp", .88));
    };
    /* one at a time: the segmenter is shared */
    const p = queue.then(run, run).catch(e => { console.warn("[cutout]", e && e.message || e); return null; });
    queue = p.then(() => {}, () => {});
    return p;
  }
  const toDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(null); f.readAsDataURL(b); });
  return {cut, toDataUrl};
})();
if(typeof module !== "undefined") module.exports = {};
