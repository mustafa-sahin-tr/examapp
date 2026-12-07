"""Topic / subtopic cover images for tests (examapp), with Ming-Image-0.2-Design through mflux.

Run (Unity closed, ~11 GB RAM):
  HF_HOME="/Volumes/Mustafas HDD/Models/hf" ~/.venvs/imagegen/bin/python -I generate.py jobs.json <out dir> [--seed N]
jobs.json: [{"key": "topic-292", "subject": "...", "prompt": "<what to draw>"}, ...]. The shared STYLE is added here.
Existing <key>.png files are skipped, so a run can be stopped and resumed. Every image gets <key>.json (prompt, seed,
size, steps, seconds). The model loads once (~3 min from the external disk); prompts are encoded in chunks.
See ~/Unity/tools/imagegen/README.md for the setup and the GPU-timeout workaround (materialize).
"""

import argparse
import json
import time
from pathlib import Path

MODEL = "/Volumes/Mustafas HDD/Models/ming-image-0.2-design-mflux-q8-te4"
STEPS = 12
WIDTH, HEIGHT = 768, 480
CHUNK = 25  # prompts encoded per text-encoder load (the 9 GB encoder is released before the DiT runs)

STYLE = (
    "Flat modern educational illustration for a children's learning app cover, soft rounded shapes, gentle gradients, "
    "bright friendly colors on a calm pastel background, clean composition with one clear focal subject, "
    "no text, no letters, no numbers, no writing, no watermark"
)


def full_prompt(subject: str) -> str:
    return f"{STYLE}. Subject: {subject}."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs")
    ap.add_argument("out")
    ap.add_argument("--seed", type=int, default=11)
    a = ap.parse_args()

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    jobs = [j for j in json.loads(Path(a.jobs).read_text()) if not (out / f"{j['key']}.png").exists()]
    print(f"{len(jobs)} to generate", flush=True)
    if not jobs:
        return

    import mlx.core as mx
    from mflux.models.common.resolution.config_resolution import ConfigResolution
    from mflux.models.ming_image.ming_image_initializer import MingImageInitializer
    from mflux.models.ming_image.variants import ming_image as ming_module
    from mflux.models.ming_image.variants.ming_image import MingImage

    # The model keeps only 16 encoded prompts; a bigger chunk evicts the first ones, and re-encoding them after the
    # text encoder is released reloads it lazily inside a GPU eval → GPU timeout. Keep the whole chunk cached.
    ming_module.PROMPT_CACHE_SIZE = max(ming_module.PROMPT_CACHE_SIZE, CHUNK + 1)
    from mlx.utils import tree_flatten

    def materialize(*modules):
        for mod in modules:
            for _, v in tree_flatten(mod.parameters()):
                mx.eval(v)

    t0 = time.time()
    for start in range(0, len(jobs), CHUNK):
        chunk = jobs[start:start + CHUNK]
        model = MingImage(model_config=ConfigResolution.resolve_restricted(MODEL, "ming-image-design", model_path=MODEL),
                          model_path=MODEL)
        if model.text_encoder is None:
            MingImageInitializer.load_text_side(model)
        materialize(model.text_encoder, model.connector, model.heads)
        for j in chunk:
            model.encode_prompt(full_prompt(j["prompt"]))
        model.release_text_encoder()
        materialize(model.transformer, model.vae)
        print(f"chunk {start // CHUNK + 1}: loaded + encoded {len(chunk)} in {time.time() - t0:.0f}s", flush=True)

        for j in chunk:
            t = time.time()
            prompt = full_prompt(j["prompt"])
            img = model.generate_image(seed=a.seed, prompt=prompt, width=WIDTH, height=HEIGHT, num_inference_steps=STEPS)
            img.image.convert("RGB").save(out / f"{j['key']}.png")
            meta = {**j, "full_prompt": prompt, "seed": a.seed, "width": WIDTH, "height": HEIGHT, "steps": STEPS,
                    "seconds": round(time.time() - t, 1),
                    "model": "Ming-Image-0.2-Design (mlx-community 4bit -> mflux, DiT q8, TE q4)"}
            (out / f"{j['key']}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
            print(f"{j['key']}: {meta['seconds']}s", flush=True)
        del model
        mx.clear_cache()
    print(f"total {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
