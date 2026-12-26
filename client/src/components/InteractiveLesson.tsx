import { useMemo, useState } from "react";
import { CheckCircle2, Circle, Lightbulb, ListChecks, Map as MapIcon, RotateCcw, Sparkles, Target, XCircle } from "lucide-react";
import type { InteractiveCheck, InteractiveLesson as InteractiveLessonData } from "@shared/interactiveLessons";
import { cn } from "@/lib/utils";

function CheckBlock({ check, onAnswered }: { check: InteractiveCheck; onAnswered?: (correct: boolean) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const correct = selected === check.correctOptionId;
  return (
    <div className="rounded-2xl border border-[#dbe7d5] bg-white/70 p-4 sm:p-5">
      <p className="flex gap-2 text-sm font-bold leading-6 text-[#2b3e31]">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#7a9a4d]" />
        {check.prompt}
      </p>
      <div className="mt-3 grid gap-2">
        {check.options.map(option => {
          const isSelected = selected === option.id;
          const isCorrect = option.id === check.correctOptionId;
          return (
            <button
              key={option.id}
              type="button"
              disabled={selected !== null}
              onClick={() => {
                setSelected(option.id);
                onAnswered?.(isCorrect);
              }}
              className={cn(
                "flex items-start gap-2.5 rounded-xl border px-4 py-3 text-left text-sm leading-6 transition-colors",
                selected === null && "border-[#d9e3d5] bg-[#f7fbf4] hover:border-[#9dbb96] hover:bg-[#eef6e9]",
                selected !== null && isCorrect && "border-[#5e9664] bg-[#e9f4e4] text-[#2e5136]",
                selected !== null && isSelected && !isCorrect && "border-[#d8a7a0] bg-[#fbf0ee] text-[#7a3b33]",
                selected !== null && !isSelected && !isCorrect && "border-[#e3e8df] bg-white text-[#8a968a]",
              )}
            >
              {selected !== null && isCorrect ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4c7e57]" />
              ) : selected !== null && isSelected ? (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#b05a4e]" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#a9bda6]" />
              )}
              {option.label}
            </button>
          );
        })}
      </div>
      {selected !== null && (
        <p className={cn("mt-3 rounded-xl px-4 py-3 text-sm leading-6", correct ? "bg-[#e9f4e4] text-[#33573c]" : "bg-[#fdf3e7] text-[#6c4d20]")} aria-live="polite">
          {correct ? check.feedbackCorrect : check.feedbackIncorrect}
        </p>
      )}
    </div>
  );
}

export default function InteractiveLesson({ lesson }: { lesson: InteractiveLessonData }) {
  const [activeTab, setActiveTab] = useState(lesson.explorer.tabs[0].id);
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(new Set([lesson.explorer.tabs[0].id]));
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [selectedSortItem, setSelectedSortItem] = useState<string | null>(null);
  const [sorted, setSorted] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const tab = lesson.explorer.tabs.find(item => item.id === activeTab) ?? lesson.explorer.tabs[0];
  const totalChecks = 1 + lesson.explorer.tabs.length;
  const correctChecks = Object.values(answers).filter(Boolean).length;
  const sortCorrect = lesson.sort.items.filter(item => sorted[item.id] === item.categoryId).length;
  const checklistTotal = useMemo(
    () => lesson.apply.checklists.reduce((sum, list) => sum + list.groups.reduce((s, g) => s + g.items.length, 0), 0),
    [lesson],
  );

  const toggleChecked = (key: string) =>
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="mt-9 space-y-10">
      <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-[#829081]">
        Interactive lesson · Source: {lesson.sourceCode} — {lesson.sourcePdf.replace("docs/", "")}
      </p>

      {/* 1. Hook */}
      <section className="max-w-3xl">
        <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#7a8d78]">
          <Sparkles className="h-3.5 w-3.5" /> Start here — decide first
        </p>
        <p className="mt-3 text-[15px] leading-7 text-[#425443]">{lesson.hook.scenario}</p>
        <div className="mt-4">
          <CheckBlock check={lesson.hook.check} onAnswered={ok => setAnswers(prev => ({ ...prev, [lesson.hook.check.id]: ok }))} />
        </div>
      </section>

      {/* 2. Objectives */}
      <section className="max-w-3xl rounded-2xl bg-[#f0f4ed] p-5 sm:p-6">
        <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#658064]">
          <Target className="h-3.5 w-3.5" /> Learning objectives — at the end of this lesson, you shall be able to
        </p>
        <ul className="mt-4 space-y-3">
          {lesson.objectives.map(objective => (
            <li key={objective} className="flex gap-3 text-sm leading-6 text-[#425443]">
              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-[#5e9664]" />
              {objective}
            </li>
          ))}
        </ul>
      </section>

      {/* Rich picture */}
      {lesson.richPicture && (
        <section className="max-w-3xl">
          <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#7a8d78]">
            <MapIcon className="h-3.5 w-3.5" /> Make a rich picture
          </p>
          <blockquote className="mt-3 border-l-[3px] border-[#77a266] bg-[#f1f6ed] px-5 py-4 text-sm leading-6 text-[#3c5d43]">
            {lesson.richPicture.definition}
          </blockquote>
          <p className="mt-4 text-[15px] leading-7 text-[#566859]">{lesson.richPicture.task}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {lesson.richPicture.elements.map(element => (
              <span key={element} className="rounded-full border border-[#cfe0c8] bg-[#f7fbf4] px-3 py-1.5 text-xs font-semibold text-[#3c5d43]">
                {element}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 3. Explore */}
      <section className="max-w-3xl">
        <h3 className="font-serif text-2xl font-semibold tracking-[-0.035em] text-[#2b3e31]">{lesson.explorer.title}</h3>
        <p className="mt-3 text-[15px] leading-7 text-[#566859]">{lesson.explorer.intro}</p>
        <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label={lesson.explorer.title}>
          {lesson.explorer.tabs.map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === activeTab}
              onClick={() => {
                setActiveTab(item.id);
                setVisitedTabs(prev => new Set(prev).add(item.id));
              }}
              className={cn(
                "rounded-full px-4 py-2 text-xs font-bold transition-colors",
                item.id === activeTab ? "bg-[#315f47] text-white" : "border border-[#cfe0c8] bg-[#f7fbf4] text-[#3c5d43] hover:bg-[#e9f4e4]",
              )}
            >
              {item.title}
              {visitedTabs.has(item.id) && item.id !== activeTab ? " ✓" : ""}
            </button>
          ))}
        </div>
        <div className="mt-5 rounded-2xl border border-[#dbe7d5] bg-[#f7fbf4] p-5 sm:p-6">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#658164]">Guide questions — think and plan well</p>
          <ol className="mt-4 space-y-2.5">
            {tab.guideQuestions.map((question, index) => (
              <li key={question} className="flex gap-3 text-sm leading-6 text-[#425443]">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e3efe0] text-[10px] font-bold text-[#417052]">
                  {index + 1}
                </span>
                {question}
              </li>
            ))}
          </ol>
          <p className="mt-5 rounded-xl bg-[#eef6e9] px-4 py-3 text-sm leading-6 text-[#33573c]">
            <span className="font-bold">Key point: </span>
            {tab.keyPoint}
          </p>
          <div className="mt-5">
            <CheckBlock key={tab.check.id} check={tab.check} onAnswered={ok => setAnswers(prev => ({ ...prev, [tab.check.id]: ok }))} />
          </div>
        </div>
        <p className="mt-3 text-xs font-semibold text-[#829081]">
          Explored {visitedTabs.size} of {lesson.explorer.tabs.length} factors · Checks correct: {correctChecks} of {totalChecks}
        </p>
      </section>

      {/* 4. Sort activity */}
      <section className="max-w-3xl">
        <h3 className="font-serif text-2xl font-semibold tracking-[-0.035em] text-[#2b3e31]">{lesson.sort.title}</h3>
        <p className="mt-3 text-[15px] leading-7 text-[#566859]">{lesson.sort.instruction}</p>
        <div className="mt-5 grid gap-2">
          {lesson.sort.items.map(item => {
            const placed = sorted[item.id];
            const isCorrect = placed === item.categoryId;
            return (
              <button
                key={item.id}
                type="button"
                disabled={isCorrect}
                onClick={() => setSelectedSortItem(selectedSortItem === item.id ? null : item.id)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm leading-6 transition-colors",
                  isCorrect && "border-[#5e9664] bg-[#e9f4e4] text-[#2e5136]",
                  !isCorrect && selectedSortItem === item.id && "border-[#315f47] bg-[#eef6e9] text-[#2b3e31]",
                  !isCorrect && selectedSortItem !== item.id && "border-[#d9e3d5] bg-white/70 text-[#425443] hover:border-[#9dbb96]",
                )}
              >
                {item.label}
                {placed && (
                  <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide", isCorrect ? "bg-[#cfe6c8] text-[#2e5136]" : "bg-[#f6ddd8] text-[#7a3b33]")}>
                    {lesson.sort.categories.find(c => c.id === placed)?.label}
                    {isCorrect ? " ✓" : " ✗ try again"}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {lesson.sort.categories.map(category => (
            <button
              key={category.id}
              type="button"
              disabled={!selectedSortItem}
              onClick={() => {
                if (!selectedSortItem) return;
                setSorted(prev => ({ ...prev, [selectedSortItem]: category.id }));
                const item = lesson.sort.items.find(i => i.id === selectedSortItem);
                if (item?.categoryId === category.id) setSelectedSortItem(null);
              }}
              className="rounded-full border border-[#cfe0c8] bg-[#f7fbf4] px-4 py-2 text-xs font-bold text-[#3c5d43] transition-colors hover:bg-[#e9f4e4] disabled:opacity-40"
            >
              {category.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setSorted({});
              setSelectedSortItem(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold text-[#829081] hover:text-[#315f47]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
        </div>
        <p className="mt-3 text-xs font-semibold text-[#829081]" aria-live="polite">
          {sortCorrect} of {lesson.sort.items.length} sorted correctly.
          {sortCorrect === lesson.sort.items.length ? ` ${lesson.sort.feedback}` : ""}
        </p>
      </section>

      {/* 5. Apply */}
      <section className="max-w-3xl">
        <h3 className="flex items-center gap-2 font-serif text-2xl font-semibold tracking-[-0.035em] text-[#2b3e31]">
          <ListChecks className="h-5 w-5 text-[#477a53]" /> {lesson.apply.title}
        </h3>
        <p className="mt-3 text-[15px] leading-7 text-[#566859]">{lesson.apply.task}</p>
        {lesson.apply.checklists.map(list => (
          <div key={list.title} className="mt-6 rounded-2xl border border-[#dbe7d5] bg-[#f7fbf4] p-5 sm:p-6">
            <h4 className="text-sm font-bold text-[#2b3e31]">{list.title}</h4>
            {list.groups.map(group => (
              <div key={group.title} className="mt-5">
                <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#658164]">{group.title}</p>
                <ul className="mt-2.5 space-y-2">
                  {group.items.map(item => {
                    const key = `${list.title}::${item}`;
                    const isChecked = checked.has(key);
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => toggleChecked(key)}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm leading-6 text-[#425443] transition-colors hover:bg-[#eef6e9]"
                          aria-pressed={isChecked}
                        >
                          {isChecked ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4c7e57]" />
                          ) : (
                            <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#a9bda6]" />
                          )}
                          <span className={cn(isChecked && "text-[#829081] line-through")}>{item}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ))}
        <p className="mt-3 text-xs font-semibold text-[#829081]">
          Field checklist: {checked.size} of {checklistTotal} items checked with the farmer.
        </p>
      </section>

      {/* 6. Reflect */}
      <section className="max-w-3xl rounded-2xl bg-[#f0f4ed] p-5 sm:p-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#658064]">Before the module assessment — reflect</p>
        <ul className="mt-4 space-y-3">
          {lesson.reflect.map(item => (
            <li key={item} className="flex gap-3 text-sm leading-6 text-[#425443]">
              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-[#5e9664]" />
              {item}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
