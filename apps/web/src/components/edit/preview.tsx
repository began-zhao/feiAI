import { useEffect, useState, useRef } from "react";
import type { EditImageView, TaskView } from "@/lib/types";
import { type Step, imageOf, render } from "./raster";
import { toast } from "../toast";
export function Preview({
  image,
  step,
  reference,
  safe,
  isolate,
}: {
  isolate?: () => void;
  image: EditImageView;
  step: Step;
  reference: string;
  safe: boolean;
}) {
  const [error, warn] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [index, choose] = useState(0);
  useEffect(() => {
    let ended = false;
    const timer = setTimeout(async () => {
      try {
        const [img, ref] = await Promise.all([imageOf(image.url), reference ? imageOf(reference) : undefined]);
        if (ended) return;
        const sizes = step.sizes;
        const [canvas] = render(img, sizes ? { ...step, sizes: [sizes[index] ?? sizes[0]!] } : step, ref, true);
        canvas!.setAttribute("aria-label", "实时预览");
        box.current?.replaceChildren(canvas!);
        warn("");
      } catch (e) {
        if (!ended) warn((e as Error).message);
      }
    }, 80);
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [image.url, step, reference, index]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-2 py-4">
      <div ref={box} className={"rt-preview" + (safe && step.tool === "adapt" ? " safe" : "") + (error ? " hidden" : "")} />
      {error && (
        <>
          <img className="max-h-[80%] max-w-full object-contain" src={image.url} alt="原图" />
          <p role="status" className="glass-sm rounded-full px-4 py-2 text-xs">
            {error}
            {isolate && error.includes("智能抠图") && (
              <button className="lib-btn ml-2" onClick={isolate}>
                抠图并继续
              </button>
            )}
          </p>
        </>
      )}
      {(step.sizes?.length ?? 0) > 1 && (
        <div className="rt-options glass-sm">
          {step.sizes!.map((v, i) => (
            <button key={v} aria-pressed={i === (step.sizes![index] ? index : 0)} onClick={() => choose(i)}>
              {v}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export async function downloadAll(t: TaskView) {
  try {
    const { zipSync } = await import("fflate");
    const files: Record<string, Uint8Array> = {};
    for (const [i, r] of t.results.entries()) {
      const file = await fetch(r.url);
      if (!file.ok) throw Error("读取图片失败");
      files[i + 1 + "-" + r.width + "x" + r.height + ".png"] = new Uint8Array(await file.arrayBuffer());
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: "application/zip" }));
    a.download = "精修作品.zip";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch (e) {
    toast.error((e as Error).message);
  }
}
