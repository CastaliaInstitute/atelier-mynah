# Mynah wake word for browsers without WebAssembly SIMD

The kiosk uses this build only when its WebAssembly SIMD probe fails. Wake-word analysis runs on the tablet. The browser sends a captured command through the usual checklist voice route after it detects “Mynah”.

The binary and English acoustic data come from [PocketSphinx 5.0.4](https://github.com/cmusphinx/pocketsphinx/tree/v5.0.4), built with Emscripten 5.0.7. The source wrapper and the pronunciation and keyword settings are included here.

To rebuild, compile PocketSphinx as a static library with `emcmake cmake -S "$source" -B "$build" -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTING=OFF`, then `cmake --build "$build" --target pocketsphinx`. From this directory, link with:

```sh
emcc -O3 -I "$source/include" -I "$build/include" \
  mynah-keyword.c "$build/libpocketsphinx.a" \
  --preload-file "$source/model/en-us/en-us@/acoustic" \
  --preload-file mynah.dict@/mynah.dict --preload-file mynah.kws@/mynah.kws \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=_keyword_buffer,_keyword_open,_keyword_reset,_keyword_process \
  -sEXPORTED_RUNTIME_METHODS=HEAP16 -o pocketsphinx.mjs
```
