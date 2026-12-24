// Runs Stockfish off the main thread. The WASM ships inside a script file, so no
// outside download is needed: we hand the bytes to the loader's own fetch() call.
importScripts('vendor/stockfish-wasm.js');
{
  const realFetch = self.fetch.bind(self);
  self.fetch = (url, opts) => {
    if (!/\.wasm$/.test(String(url).split(/[?#]/)[0])) return realFetch(url, opts);   // any name: a page run from its offline copy loses the #sf.wasm part
    const bin = atob(self.SF_WASM_B64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    self.SF_WASM_B64 = '';
    return Promise.resolve(new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } }));
  };
}
importScripts('vendor/stockfish.js');
