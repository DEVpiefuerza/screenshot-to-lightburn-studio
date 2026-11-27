import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download, Loader2, Upload, AlertTriangle, ImageIcon } from "lucide-react";
import { downloadText, makeSampleFloorPlan, toDxf, vectorize, type LineColor, type VectorResult } from "@/lib/vectorize";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Screenshot to Lightburn — laser-ready vectors" },
      { name: "description", content: "Upload a black-and-white floor plan screenshot and download a clean, single-line SVG or DXF for LightBurn. Runs in your browser." },
      { property: "og:title", content: "Screenshot to Lightburn" },
      { property: "og:description", content: "Convert floor-plan screenshots into single-line, laser-ready SVG and DXF files, entirely in your browser." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function loadImageData(src: string): Promise<ImageData> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d");
      if (!g) { rej(new Error("Could not read that image.")); return; }
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      res(g.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = () => rej(new Error("Could not read that image."));
    img.src = src;
  });
}

function Index() {
  const [src, setSrc] = useState<string | null>(null);
  const [name, setName] = useState("drawing");
  const [auto, setAuto] = useState(true);
  const [threshold, setThreshold] = useState(128);
  const [lineColor, setLineColor] = useState<LineColor>("auto");
  const [turdsize, setTurdsize] = useState(2);
  const [opt, setOpt] = useState(0.2);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VectorResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const takeFile = (f: File | undefined) => {
    if (!f) return;
    if (!/image\/(png|jpe?g)/.test(f.type)) { setError("Please choose a PNG or JPG image."); return; }
    setError(null); setResult(null);
    setName(f.name.replace(/\.[^.]+$/, ""));
    const r = new FileReader();
    r.onload = () => setSrc(r.result as string);
    r.readAsDataURL(f);
  };

  const generate = useCallback(async () => {
    if (!src) return;
    setBusy(true); setError(null);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const data = await loadImageData(src);
      const r = await vectorize(data, { autoThreshold: auto, threshold, lineColor, turdsize, opttolerance: opt });
      if (r.polylines.length === 0) throw new Error("Nothing was traced. Try a different threshold or line color.");
      setResult(r);
      if (auto) setThreshold(r.usedThreshold);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e)); setResult(null);
    } finally { setBusy(false); }
  }, [src, auto, threshold, lineColor, turdsize, opt]);

  const previewSvg = result?.svg
    .replace(/width="[^"]+mm" height="[^"]+mm"/, 'width="100%" height="100%"')
    .replaceAll('stroke-width="0.1"', 'stroke-width="1"');

  return (
    <div className="min-h-screen">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-baseline justify-between px-6 py-5">
          <h1 className="font-mono text-lg font-semibold tracking-tight">
            Screenshot<span className="text-primary"> → </span>Lightburn
          </h1>
          <p className="hidden font-mono text-xs text-muted-foreground sm:block">single-line svg / dxf · runs locally</p>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[340px_1fr]">
        <section className="space-y-6">
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); takeFile(e.dataTransfer.files[0]); }}
            onClick={() => fileRef.current?.click()}
            className={`cursor-pointer rounded-md border-2 border-dashed p-4 text-center transition-colors ${drag ? "border-primary bg-accent" : "border-border bg-card hover:border-primary"}`}
          >
            <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => takeFile(e.target.files?.[0])} />
            {src ? (
              <img src={src} alt="Uploaded drawing" className="mx-auto max-h-48 object-contain" />
            ) : (
              <div className="py-8">
                <Upload className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
                <p className="text-sm font-medium">Drop a PNG or JPG here</p>
                <p className="text-xs text-muted-foreground">or click to browse</p>
              </div>
            )}
          </div>
          <Button variant="outline" size="sm" className="w-full font-mono" onClick={() => { setResult(null); setName("sample-floorplan"); setSrc(makeSampleFloorPlan()); }}>
            <ImageIcon /> Load sample floor plan
          </Button>

          <div className="space-y-5 rounded-md border border-border bg-card p-4">
            <Control label="Line detection threshold" value={auto ? `auto (${threshold})` : String(threshold)}>
              <Slider min={0} max={255} step={1} value={[threshold]} disabled={auto} onValueChange={(v) => setThreshold(v[0] ?? 128)} />
              <div className="flex items-center gap-2">
                <Checkbox id="auto" checked={auto} onCheckedChange={(c) => setAuto(c === true)} />
                <Label htmlFor="auto" className="text-xs">Auto (recommended)</Label>
              </div>
            </Control>
            <Control
              label="Line color"
              value={result && lineColor === "auto" ? (result.inverted ? "light on dark" : "dark on light") : ""}
            >
              <Select value={lineColor} onValueChange={(value) => {
                if (value === "auto" || value === "dark" || value === "light") setLineColor(value);
              }}>
                <SelectTrigger aria-label="Line color" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto-detect</SelectItem>
                  <SelectItem value="dark">Dark lines on light</SelectItem>
                  <SelectItem value="light">Light lines on dark</SelectItem>
                </SelectContent>
              </Select>
            </Control>
            <Control label="Remove specks" value={String(turdsize)} helper="Ignores tiny dots and noise smaller than this size.">
              <Slider min={0} max={20} step={1} value={[turdsize]} onValueChange={(v) => setTurdsize(v[0] ?? 2)} />
            </Control>
            <Control label="Simplify curves" value={opt.toFixed(2)} helper="Higher = smoother, fewer points. Lower = more faithful to the source.">
              <Slider min={0} max={3} step={0.05} value={[opt]} onValueChange={(v) => setOpt(v[0] ?? 0.2)} />
            </Control>
          </div>

          <Button className="w-full font-mono" size="lg" disabled={!src || busy} onClick={generate}>
            {busy ? <><Loader2 className="animate-spin" /> Tracing…</> : "Generate Vector"}
          </Button>
        </section>

        <section className="space-y-4">
          <div className="bg-blueprint relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md border border-border p-4">
            {busy && <Loader2 className="absolute h-8 w-8 animate-spin text-primary" />}
            {previewSvg ? (
              <div className="h-full w-full" dangerouslySetInnerHTML={{ __html: previewSvg }} />
            ) : (
              !busy && <p className="font-mono text-sm text-muted-foreground">Vector preview appears here</p>
            )}
          </div>

          {error && <Notice tone="error">{error}</Notice>}
          {result?.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={!result} onClick={() => result && downloadText(result.svg, `${name}.svg`, "image/svg+xml")}>
              <Download /> Download SVG
            </Button>
            <Button variant="outline" disabled={!result} onClick={async () => result && downloadText(await toDxf(result), `${name}.dxf`, "application/dxf")}>
              <Download /> Download DXF
            </Button>
            {result && (
              <p className="font-mono text-xs text-muted-foreground" data-testid="vector-summary">
                {result.polylines.length} paths · {result.nodeCount.toLocaleString()} nodes · {(result.width * 0.2645833).toFixed(1)}×{(result.height * 0.2645833).toFixed(1)} mm · {result.duplicatesRemoved} duplicate segments removed
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function Control({ label, value, helper, children }: { label: string; value?: string; helper?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-between gap-3 font-mono text-xs">
        <span className="font-medium">{label}</span>
        {value && <span className="text-right text-muted-foreground">{value}</span>}
      </div>
      {children}
      {helper && <p className="text-xs text-muted-foreground">{helper}</p>}
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "error"; children: ReactNode }) {
  return (
    <div className={`flex gap-2 rounded-md px-3 py-2 text-sm ${tone === "warn" ? "bg-warning text-warning-foreground" : "bg-destructive text-destructive-foreground"}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{children}</span>
    </div>
  );
}
