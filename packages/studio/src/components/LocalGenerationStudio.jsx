"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cancelGeneration, generateWithProvider } from "../generationProviders.js";

const TASKS = [
  { id: "image", label: "Imagem local", taskType: "text_to_image", kind: "image" },
  { id: "video", label: "Texto para vídeo", taskType: "text_to_video", kind: "video" },
  { id: "i2v", label: "Imagem para vídeo", taskType: "image_to_video", kind: "video", needsImage: true },
];

function modelId(model) {
  return model?.id || model?.model_id || model?.name || "";
}

function modelLabel(model) {
  return model?.name || model?.label || model?.id || model?.model_id || "Modelo local";
}

export default function LocalGenerationStudio({ onGenerationStart, onGenerationEnd, onGenerationComplete, onGenerationError }) {
  const [taskId, setTaskId] = useState("image");
  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [steps, setSteps] = useState(20);
  const [seed, setSeed] = useState(-1);
  const [imageUrl, setImageUrl] = useState("");
  const [imagePreview, setImagePreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState("");
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [binaryStatus, setBinaryStatus] = useState(null);
  const [wanStatus, setWanStatus] = useState(null);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(window.localStorage.getItem("ai-studio-local-media-v1") || "[]");
      return Array.isArray(saved) ? saved.slice(0, 30) : [];
    } catch {
      return [];
    }
  });
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const task = TASKS.find((item) => item.id === taskId) || TASKS[0];
  const isElectron = typeof window !== "undefined" && window.localAI?.isElectron === true;

  useEffect(() => {
    if (!isElectron || typeof window.localAI?.onDownloadProgress !== "function") return undefined;
    const unsubscribe = window.localAI.onDownloadProgress((event) => {
      if (!event || (downloading && event.id !== downloading)) return;
      setDownloadProgress(event);
    });
    return () => unsubscribe?.();
  }, [isElectron, downloading]);

  useEffect(() => {
    if (!isElectron) return undefined;
    let cancelled = false;
    const checkEngines = async () => {
      try {
        const [binary, config] = await Promise.all([
          window.localAI.getBinaryStatus?.(),
          window.localAI.wan2gp.getConfig?.(),
        ]);
        if (cancelled) return;
        setBinaryStatus(binary || null);
        if (config) {
          const status = await window.localAI.wan2gp.check?.({ quick: true });
          if (!cancelled) setWanStatus(status || { ok: false, error: "Status do Wan2GP indisponível." });
        } else if (!cancelled) {
          setWanStatus({ ok: false, error: "Configure a instalação ou o servidor Wan2GP." });
        }
      } catch (err) {
        if (!cancelled) setWanStatus({ ok: false, error: err?.message || "Não foi possível verificar o motor Wan2GP." });
      }
    };
    void checkEngines();
    return () => { cancelled = true; };
  }, [isElectron]);

  const refreshModels = useCallback(async (currentTask = task) => {
    if (!isElectron) {
      setModels([]);
      return;
    }
    setRefreshing(true);
    setError("");
    try {
      const bridge = window.localAI;
      const isImage = currentTask.kind === "image";
      const listed = isImage
        ? await Promise.all([bridge.listModels(), bridge.wan2gp.listModels()])
        : [await bridge.wan2gp.listModels()];
      const rawList = listed.flatMap((items) => Array.isArray(items) ? items : []);
      const safeList = isImage
        ? rawList.filter((item) => item?.type === "image" || !item?.provider || item?.provider !== "wan2gp")
        : rawList.filter((item) => item?.type === "video" && (currentTask.id !== "i2v" || item?.needsImage === true) && (currentTask.id !== "video" || item?.needsImage !== true));
      setModels(safeList);
      setSelectedModel((previous) => safeList.some((item) => modelId(item) === previous)
        ? previous
        : modelId(safeList[0]));
    } catch (err) {
      setModels([]);
      setError(err?.message || "Não foi possível carregar os modelos locais.");
    } finally {
      setRefreshing(false);
    }
  }, [isElectron, task]);

  useEffect(() => {
    void refreshModels(task);
  }, [taskId, isElectron, refreshModels]); // refresh only when the selected task/runtime changes

  useEffect(() => {
    setImagePreview(imageUrl || "");
    return () => {
      if (imageUrl && imageUrl.startsWith("blob:")) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  useEffect(() => {
    try {
      window.localStorage.setItem("ai-studio-local-media-v1", JSON.stringify(history.slice(0, 30)));
    } catch {
      // Local history is best-effort when browser storage is unavailable or full.
    }
  }, [history]);

  const selected = useMemo(
    () => models.find((item) => modelId(item) === selectedModel) || null,
    [models, selectedModel],
  );
  const selectedIsWan = selected?.provider === "wan2gp" || modelId(selected).startsWith("wan2gp:");
  const missingAuxiliary = Boolean(selected?.requiresAuxiliary) &&
    ["llm", "vae"].some((key) => selected?.auxiliaryStatus?.[key] !== "downloaded");
  const selectedReady = Boolean(selected) &&
    (selectedIsWan ? selected.ready !== false : selected.state === "downloaded") &&
    !missingAuxiliary;

  const handleImage = (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Selecione um arquivo de imagem válido.");
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setImagePreview(url);
    setError("");
  };

  const handleDownload = async (model) => {
    const id = modelId(model);
    if (!id || !window.localAI?.downloadModel) return;
    setDownloading(id);
    setDownloadProgress({ id, phase: "starting", progress: 0 });
    setError("");
    try {
      await window.localAI.downloadModel(id);
      await refreshModels(task);
    } catch (err) {
      setError(err?.message || "Falha ao baixar o modelo.");
    } finally {
      setDownloading("");
      setDownloadProgress(null);
    }
  };

  const handleDownloadAuxiliary = async (key) => {
    const id = key === "llm" ? "__llm__" : "__vae__";
    if (!window.localAI?.downloadAuxiliary || downloading) return;
    setDownloading(id);
    setDownloadProgress({ id, phase: "starting", progress: 0 });
    setError("");
    try {
      await window.localAI.downloadAuxiliary(key);
      await refreshModels(task);
    } catch (err) {
      setError(err?.message || "Falha ao baixar o arquivo auxiliar.");
    } finally {
      setDownloading("");
      setDownloadProgress(null);
    }
  };

  const handleGenerate = async () => {
    if (!isElectron) {
      setError("A geração local está disponível somente no aplicativo desktop Electron.");
      return;
    }
    if (!selectedModel) {
      setError("Escolha um modelo local.");
      return;
    }
    if (!prompt.trim()) {
      setError("Escreva um prompt antes de gerar.");
      return;
    }
    if (task.needsImage && !imageUrl) {
      setError("Envie a imagem inicial para gerar o vídeo.");
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    setProgress({ phase: "submitted", progress: 0 });
    onGenerationStart?.();
    try {
      const response = await generateWithProvider({
        providerId: "electron-local",
        taskType: task.taskType,
        params: {
          localModelId: selectedModel,
          model: selectedModel,
          prompt: prompt.trim(),
          negative_prompt: negativePrompt.trim(),
          aspect_ratio: aspectRatio,
          steps: Number(steps) || undefined,
          seed: Number(seed),
          image_url: imageUrl || undefined,
        },
        onProgress: (event) => setProgress(event),
      });
      const asset = response.assets?.[0];
      if (!asset?.url) throw new Error("O motor terminou sem retornar um arquivo de mídia.");
      const completed = { ...asset, prompt: prompt.trim(), model: selectedModel, createdAt: new Date().toISOString() };
      setResult(completed);
      setHistory((previous) => [completed, ...previous.filter((item) => item.url !== completed.url)].slice(0, 30));
      onGenerationComplete?.({ url: asset.url, model: selectedModel, prompt: prompt.trim(), type: task.kind });
    } catch (err) {
      const message = err?.message || "Falha na geração local.";
      setError(message);
      onGenerationError?.(message);
    } finally {
      setBusy(false);
      onGenerationEnd?.();
    }
  };

  const handleCancel = async () => {
    try {
      await cancelGeneration("electron-local");
    } catch (err) {
      setError(err?.message || "Não foi possível cancelar a geração.");
    }
  };

  const selectClass = "w-full rounded-lg border border-white/10 bg-[#111] px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400";
  const inputClass = "w-full rounded-lg border border-white/10 bg-[#111] px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400";

  return (
    <div className="h-full w-full overflow-y-auto bg-[#050505] p-4 text-white md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-cyan-400">AI Studio Ultimate</p>
            <h1 className="mt-2 text-2xl font-bold md:text-3xl">Local Generation Hub</h1>
            <p className="mt-2 max-w-2xl text-sm text-white/50">Gere imagens e vídeos usando os motores locais já integrados ao aplicativo desktop.</p>
          </div>
          <div className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-white/60">
            {isElectron ? "Electron desktop" : "Modo web — geração local indisponível"}
          </div>
        </header>

        {!isElectron && (
          <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80">
            Este painel funciona no aplicativo desktop Electron. No navegador, continue usando os estúdios cloud existentes.
          </div>
        )}


        {isElectron && (
          <div className="mb-4 grid w-full max-w-7xl gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-white/[0.025] p-3 text-xs">
              <p className="font-semibold text-white/75">Motor sd.cpp</p>
              <p className={binaryStatus?.ready ? "mt-1 text-emerald-300" : "mt-1 text-amber-200"}>
                {binaryStatus?.ready ? "Binário pronto" : binaryStatus?.exists ? "Binário instalado, mas não validado" : "Binário não instalado"}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.025] p-3 text-xs">
              <p className="font-semibold text-white/75">Motor Wan2GP</p>
              <p className={wanStatus?.ok ? "mt-1 text-emerald-300" : "mt-1 text-amber-200"}>
                {wanStatus?.ok ? "Conectado (" + (wanStatus.mode || "pronto") + ")" : wanStatus?.error || "Verificando configuração…"}
              </p>
            </div>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="space-y-5 rounded-2xl border border-white/10 bg-white/[0.025] p-4 md:p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-xs font-semibold text-white/60">
                Tipo de geração
                <select className={selectClass} value={taskId} onChange={(event) => { setTaskId(event.target.value); setResult(null); setProgress(null); }}>
                  {TASKS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label className="space-y-2 text-xs font-semibold text-white/60">
                Modelo local
                <select className={selectClass} value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)} disabled={!models.length || refreshing}>
                  {models.map((model) => <option key={modelId(model)} value={modelId(model)}>{modelLabel(model)}</option>)}
                </select>
              </label>
            </div>

            {selected && (
              <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                <p className="text-sm font-semibold">{modelLabel(selected)}</p>
                {selected.description && <p className="mt-1 text-xs leading-5 text-white/45">{selected.description}</p>}
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-white/40">
                  {selected.provider && <span className="rounded bg-white/5 px-2 py-1">{selected.provider}</span>}
                  {selected.type && <span className="rounded bg-white/5 px-2 py-1">{selected.type}</span>}
                  {selected.sizeGB && <span className="rounded bg-white/5 px-2 py-1">{selected.sizeGB} GB</span>}
                </div>
              </div>
            )}

            {task.needsImage && (
              <label className="block space-y-2 text-xs font-semibold text-white/60">
                Imagem inicial
                <input className={inputClass} type="file" accept="image/*" onChange={(event) => handleImage(event.target.files?.[0])} />
                {imagePreview && <img src={imagePreview} alt="Imagem inicial selecionada" className="max-h-56 rounded-xl border border-white/10 object-contain" />}
              </label>
            )}

            <label className="block space-y-2 text-xs font-semibold text-white/60">
              Prompt
              <textarea className={inputClass + " min-h-32 resize-y"} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Descreva a imagem ou o vídeo que deseja criar..." />
            </label>
            <label className="block space-y-2 text-xs font-semibold text-white/60">
              Prompt negativo
              <textarea className={inputClass + " min-h-20 resize-y"} value={negativePrompt} onChange={(event) => setNegativePrompt(event.target.value)} placeholder="Elementos que deseja evitar (opcional)" />
            </label>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-2 text-xs font-semibold text-white/60">
                Proporção
                <select className={selectClass} value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)}>
                  {["1:1", "4:3", "3:4", "16:9", "9:16"].map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label className="space-y-2 text-xs font-semibold text-white/60">
                Steps
                <input className={inputClass} type="number" min="1" max="100" value={steps} onChange={(event) => setSteps(event.target.value)} />
              </label>
              <label className="space-y-2 text-xs font-semibold text-white/60">
                Seed (-1 aleatória)
                <input className={inputClass} type="number" value={seed} onChange={(event) => setSeed(event.target.value)} />
              </label>
            </div>

            {progress && (
              <div className="space-y-2 rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-3" role="status">
                <div className="flex justify-between text-xs text-cyan-100/80">
                  <span>{progress.phase || progress.status || "Processando"}</span>
                  <span>{typeof progress.progress === "number" ? Math.round(progress.progress <= 1 ? progress.progress * 100 : progress.progress) + "%" : "…"}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-cyan-400 transition-all" style={{ width: typeof progress.progress === "number" ? Math.max(2, Math.min(100, progress.progress <= 1 ? progress.progress * 100 : progress.progress)) + "%" : "8%" }} />
                </div>
              </div>
            )}

            {selected && !selectedReady && (
              <p className="rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-100/80">
                {missingAuxiliary ? "Baixe os arquivos auxiliares exigidos por este modelo antes de gerar." : selectedIsWan ? (selected.unavailableReason || "Este modelo não está disponível na configuração Wan2GP atual.") : "Baixe o modelo selecionado antes de iniciar a geração."}
              </p>
            )}
            {error && <div className="rounded-lg border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-200" role="alert">{error}</div>}

            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={handleGenerate} disabled={!isElectron || busy || refreshing || !selectedReady} className="rounded-xl bg-cyan-400 px-5 py-3 text-sm font-bold text-black transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40">
                {busy ? "Gerando..." : "Gerar localmente"}
              </button>
              {busy && <button type="button" onClick={handleCancel} className="rounded-xl border border-red-400/30 px-5 py-3 text-sm font-semibold text-red-200 hover:bg-red-400/10">Cancelar geração</button>}
              <button type="button" onClick={() => refreshModels(task)} disabled={!isElectron || refreshing} className="rounded-xl border border-white/10 px-5 py-3 text-sm font-semibold text-white/70 hover:bg-white/5 disabled:opacity-40">
                {refreshing ? "Atualizando..." : "Atualizar modelos"}
              </button>
            </div>
          </section>

          <aside className="space-y-4">
            <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
              <h2 className="text-sm font-bold">Gerenciador de modelos</h2>
              <p className="mt-1 text-xs leading-5 text-white/45">Modelos de imagem sd.cpp podem ser baixados pelo aplicativo. Modelos Wan2GP dependem da instalação/configuração do Wan2GP.</p>
              <div className="mt-4 space-y-2">
                {models.length === 0 && <p className="text-xs text-white/40">{refreshing ? "Carregando catálogo..." : "Nenhum modelo retornado pelo motor."}</p>}
                {models.map((model) => {
                  const id = modelId(model);
                  const installed = model.state === "downloaded" || model.installed === true || model.downloaded === true || model.isDownloaded === true;
                  const isWanModel = model.provider === "wan2gp" || id.startsWith("wan2gp:");
                  const ready = model.ready !== false;
                  const canDownload = task.kind === "image" && !isWanModel && typeof window !== "undefined" && !!window.localAI?.downloadModel && !installed;
                  return (
                    <div key={id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-black/20 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{modelLabel(model)}</p>
                        
                        <p className="mt-1 text-[10px] text-white/35">{installed ? "Instalado" : isWanModel ? (ready ? "Disponível via Wan2GP" : "Indisponível nesta instalação") : model.state === "partial" ? "Download parcial" : "Disponível no catálogo"}</p>
                        {model.availabilityNote && <p className="mt-1 text-[10px] text-amber-200/80">{model.availabilityNote}</p>}
                        {model.unavailableReason && <p className="mt-1 text-[10px] text-red-200/80">{model.unavailableReason}</p>}
                        {model.requiresAuxiliary && (
                          <div className="mt-3 space-y-2 border-t border-white/[0.07] pt-2">
                            {["llm", "vae"].map((key) => {
                              const auxId = key === "llm" ? "__llm__" : "__vae__";
                              const done = model.auxiliaryStatus?.[key] === "downloaded";
                              const label = key === "llm" ? "Codificador de texto (LLM)" : "VAE";
                              return (
                                <div key={key} className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] text-white/45">{label}: {done ? "instalado" : "necessário"}</span>
                                  {!done && (
                                    <button type="button" onClick={() => handleDownloadAuxiliary(key)} disabled={!!downloading} className="rounded-md border border-cyan-400/30 px-2 py-1 text-[10px] font-bold text-cyan-200 disabled:opacity-40">
                                      {downloading === auxId ? Math.round((downloadProgress?.progress || 0) * 100) + "%" : "Baixar"}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {downloading === id && downloadProgress && (
                          <div className="mt-2 h-1 overflow-hidden rounded bg-white/10">
                            <div className="h-full bg-cyan-400 transition-all" style={{ width: Math.max(1, Math.min(100, (downloadProgress.progress || 0) * 100)) + "%" }} />
                          </div>
                        )}
                      </div>
                      {canDownload && !installed && <button type="button" onClick={() => handleDownload(model)} disabled={!!downloading} className="shrink-0 rounded-md border border-cyan-400/30 px-2.5 py-1.5 text-[10px] font-bold text-cyan-200 disabled:opacity-40">{downloading === id ? Math.round((downloadProgress?.progress || 0) * 100) + "%" : "Baixar"}</button>}
                    </div>
                  );
                })}
              </div>
            </section>

            {result && (
              <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                <h2 className="text-sm font-bold">Resultado</h2>
                {result.type === "video" ? (
                  <video src={result.url} controls className="mt-3 max-h-80 w-full rounded-lg bg-black" />
                ) : (
                  <img src={result.url} alt="Imagem gerada" className="mt-3 max-h-80 w-full rounded-lg object-contain" />
                )}
                <a href={result.url} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-xs font-bold text-cyan-300 hover:text-cyan-200">Abrir arquivo gerado</a>
              </section>
            )}
            <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-bold">Biblioteca local</h2>
                <span className="text-[10px] text-white/35">{history.length}/30 itens</span>
              </div>
              <p className="mt-1 text-xs text-white/40">Histórico salvo neste computador e neste perfil do aplicativo.</p>
              <div className="mt-3 space-y-2">
                {history.length === 0 && <p className="text-xs text-white/35">Suas gerações aparecerão aqui.</p>}
                {history.map((item, index) => (
                  <div key={item.url + index} className="flex items-center gap-3 rounded-lg border border-white/[0.07] bg-black/20 p-2">
                    {item.type === "video" ? (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-white/5 text-[10px] text-white/50">VIDEO</div>
                    ) : (
                      <img src={item.url} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{item.prompt || modelLabel({ id: item.model })}</p>
                      <p className="mt-1 truncate text-[10px] text-white/35">{item.model}</p>
                    </div>
                    <a href={item.url} target="_blank" rel="noreferrer" className="shrink-0 text-[10px] font-bold text-cyan-300">Abrir</a>
                  </div>
                ))}
              </div>
              {history.length > 0 && <button type="button" onClick={() => { if (window.confirm("Limpar o histórico local deste aplicativo?")) setHistory([]); }} className="mt-3 text-[10px] font-semibold text-white/40 hover:text-red-300">Limpar histórico local</button>}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
