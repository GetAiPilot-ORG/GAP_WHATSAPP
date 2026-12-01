import { useState } from "react";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { ArrowUpRight, Info, Play, X } from "lucide-react";

export default function TutorialHelp({ videos, text, className = "", iconSize = "w-3.5 h-3.5" }) {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [id, title] = videos.find(([videoId]) => videoId === activeId) || videos[0];

  function close() {
    setOpen(false);
    setPlaying(false);
    setActiveId(null);
  }

  return (
    <>
      <button
        type="button"
        aria-label="Open video guides"
        aria-haspopup="dialog"
        title="Video guides"
        onClick={event => {
          event.stopPropagation();
          setOpen(true);
        }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 ${className}`}
      >
        <Info aria-hidden="true" className={iconSize} />
      </button>
      <Dialog open={open} onClose={close} className="relative z-[100]">
        <div className="fixed inset-0 bg-slate-950/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center overflow-y-auto p-3 sm:p-6">
          <DialogPanel className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white text-left text-slate-900 shadow-xl">
            <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5 sm:px-6">
              <div>
                <DialogTitle className="text-base font-semibold">Video guides</DialogTitle>
                {text && <p className="mt-1 text-sm leading-5 text-slate-600">{text}</p>}
              </div>
              <button type="button" onClick={close} aria-label="Close video guides" className="shrink-0 rounded-lg p-2 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600">
                <X className="size-5" />
              </button>
            </div>
            <div className="px-5 pb-5 sm:px-6">
              <div className="aspect-video min-h-[200px] overflow-hidden rounded-xl bg-slate-950">
                {playing ? (
                  <iframe
                    key={id}
                    title={title}
                    src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&iv_load_policy=3`}
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                    className="h-full w-full border-0"
                  />
                ) : (
                  <button type="button" onClick={() => setPlaying(true)} aria-label={`Play ${title}`} className="group relative grid h-full w-full place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white">
                    <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" className="absolute inset-0 h-full w-full object-cover opacity-65" />
                    <span className="relative grid size-14 place-items-center rounded-full bg-white text-slate-950 transition-colors group-hover:bg-blue-100 group-hover:text-blue-950">
                      <Play aria-hidden="true" className="ml-0.5 size-5 fill-current" />
                    </span>
                  </button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-sm font-semibold">{title}</p>
                <a href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 underline underline-offset-2">
                  Open on YouTube <ArrowUpRight aria-hidden="true" className="size-3" />
                </a>
              </div>
              {videos.length > 1 && (
                <ul aria-label="Available guides" className="mt-4 max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                  {videos.map(([videoId, videoTitle]) => (
                    <li key={videoId}>
                      <button
                        type="button"
                        aria-pressed={videoId === id}
                        onClick={() => {
                          if (videoId === id) return;
                          setActiveId(videoId);
                          setPlaying(false);
                        }}
                        className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${videoId === id ? "bg-blue-50 font-medium text-blue-900" : "text-slate-700 hover:bg-slate-50"}`}
                      >
                        <Play aria-hidden="true" className="size-3.5 shrink-0" /> {videoTitle}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </>
  );
}
