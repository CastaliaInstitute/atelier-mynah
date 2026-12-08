# Local Mynah wake word

The kiosk uses the Apache-2.0 Sherpaw 0.3.0 WebAssembly keyword spotter and the Sherpa ONNX bilingual Zipformer keyword-spotting model. The two pronunciation variants encode “MY-nuh.”

- Runtime source: https://github.com/moeru-ai/sherpaw/tree/main/packages/kws
- Model source: https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models
- Model archive: `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2`

The model pack contains the original chunk-16 INT8 encoder and joiner, FP32 decoder, and token table. The JSON describes the byte ranges of these files in the pack. The WASM binary comes from `@sherpaw/kws@0.3.0`. Both ESM bundles are built with esbuild from the package’s main and worker entry points.
