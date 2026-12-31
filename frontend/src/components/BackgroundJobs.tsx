import { Link, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useGenerationSession } from '../lib/generationSession';
import { usePaperBuild } from '../lib/paperBuild';

function Pill({ to, text, detail }: { to: string; text: string; detail: string }) {
  return (
    <Link
      to={to}
      title={detail}
      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full hover:bg-indigo-100 transition-colors max-w-[16rem]"
    >
      <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
      <span className="truncate">{text}</span>
    </Link>
  );
}

const counts = ({ done, total }: { done: number; total: number }) => (total > 0 ? ` ${done}/${total}` : '');

/** Work that keeps running while you use another page: click to go back to it. */
export default function BackgroundJobs() {
  const { pathname } = useLocation();
  const generation = useGenerationSession();
  const paper = usePaperBuild();

  const onGenerate = pathname.startsWith('/generate');
  const onPapers = pathname.startsWith('/question-papers');
  const showGeneration = generation.loading && !onGenerate;
  const showPaper = paper.status === 'running' && !onPapers;
  if (!showGeneration && !showPaper) return null;

  return (
    <div role="status" aria-label="Running in the background" className="flex items-center gap-2">
      {showGeneration && (
        <Pill
          to="/generate"
          text={`Creating questions${counts(generation.progress)}`}
          detail={generation.label || 'Generating questions'}
        />
      )}
      {showPaper && (
        <Pill to="/question-papers" text={`Building paper${counts(paper.progress)}`} detail={paper.label || 'Question paper'} />
      )}
    </div>
  );
}
