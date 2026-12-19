import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { RELATIONAL_SUBJECTS } from '../data/syllabus';
import { SubjectCode, SubjectMeta, SyllabusTopic, ViewerContext } from '../types/vault';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  topicLabel?: string;
  createdAt: number;
}

interface TopicChatbotProps {
  syllabusTopics: SyllabusTopic[];
  allSubjects?: SubjectMeta[];
  activeSubjectCode: SubjectCode;
  activeTopicId: string;
  viewerContext: ViewerContext | null;
  isOpen: boolean;
  onToggleOpen: (nextOpen?: boolean) => void;
}

const CHAT_STORAGE_KEY = 'alv_topic_chat_history_v1';

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b_${idx++}`} className="font-semibold text-slate-950 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`c_${idx++}`}
          className="px-1 py-0.5 rounded bg-[#EEF3F9] dark:bg-[#132036] font-mono text-[11px] text-[#0F2744] dark:text-[#7EB3EC]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function FormattedChatText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-xs sm:text-[13px] leading-relaxed break-words">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={i} className="h-1" />;
        }
        if (trimmed.startsWith('### ') || trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
          const headingText = trimmed.replace(/^#{1,3}\s+/, '');
          return (
            <p key={i} className="font-bold text-slate-950 dark:text-white pt-1">
              {renderInlineMarkdown(headingText)}
            </p>
          );
        }
        if (/^[-*•]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#1D4B82] dark:bg-[#7EB3EC] shrink-0" />
              <span>{renderInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ''))}</span>
            </div>
          );
        }
        const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={i} className="flex items-start gap-1.5 pl-0.5">
              <span className="font-mono font-bold text-[#0F2744] dark:text-[#7EB3EC] shrink-0">
                {numMatch[1]}
              </span>
              <span>{renderInlineMarkdown(numMatch[2])}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function TopicChatbot({
  syllabusTopics,
  allSubjects,
  activeSubjectCode,
  activeTopicId,
  viewerContext,
  isOpen,
  onToggleOpen,
}: TopicChatbotProps) {
  const [selectedSubject, setSelectedSubject] = useState<SubjectCode>(activeSubjectCode);
  const [selectedTopicId, setSelectedTopicId] = useState<string>(activeTopicId);
  const [mode, setMode] = useState<'tutor' | 'fast'>('tutor');
  const [inputValue, setInputValue] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        if (Array.isArray(parsed)) return parsed.slice(-40);
      }
    } catch {
      // ignore invalid cache
    }
    return [];
  });

  const scrollThreadRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync chatbot topic selector when user navigates to a different subject/topic/viewer
  useEffect(() => {
    if (viewerContext) {
      setSelectedSubject(viewerContext.record.subjectCode);
      if (viewerContext.topicObj) {
        setSelectedTopicId(viewerContext.topicObj.topicId);
      } else if ('topicId' in viewerContext.record && viewerContext.record.topicId) {
        setSelectedTopicId(viewerContext.record.topicId);
      }
      return;
    }
    setSelectedSubject(activeSubjectCode);
    setSelectedTopicId(activeTopicId);
  }, [activeSubjectCode, activeTopicId, viewerContext]);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-40)));
    } catch {
      // ignore quota errors
    }
  }, [messages]);

  useEffect(() => {
    if (!isOpen) return;
    const el = scrollThreadRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isOpen, isStreaming]);

  useEffect(() => {
    if (isOpen) {
      const id = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(id);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const subjectTopics = useMemo(
    () => syllabusTopics.filter((t) => t.subjectCode === selectedSubject),
    [syllabusTopics, selectedSubject]
  );

  const activeTopicObj = useMemo(
    () => subjectTopics.find((t) => t.topicId === selectedTopicId) || null,
    [subjectTopics, selectedTopicId]
  );

  const subjectList = useMemo(
    () => (allSubjects && allSubjects.length > 0 ? allSubjects : Object.values(RELATIONAL_SUBJECTS)),
    [allSubjects]
  );

  const subjectMeta = useMemo(
    () =>
      subjectList.find((s) => s.code === selectedSubject) ||
      RELATIONAL_SUBJECTS[selectedSubject] ||
      subjectList[0] ||
      RELATIONAL_SUBJECTS['9709'],
    [subjectList, selectedSubject]
  );

  const starterPrompts = useMemo(() => {
    const topicLabel = activeTopicObj ? activeTopicObj.topicName : subjectMeta.name;
    if (activeTopicObj) {
      return [
        `Summarize key exam points & definitions for ${topicLabel}`,
        `What are the most common mark scheme mistakes in ${topicLabel}?`,
        `Give me a quick step-by-step practice problem on ${topicLabel}`,
      ];
    }
    return [
      `Summarize the highest-yield ${subjectMeta.name} (${subjectMeta.code}) AS/A2 topics`,
      `How do Cambridge mark schemes award marks in ${subjectMeta.name} Paper 1 & Paper 2?`,
      `Quiz me on a ${subjectMeta.name} (${subjectMeta.code}) syllabus topic`,
    ];
  }, [activeTopicObj, subjectMeta]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || isStreaming) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorMessage('');
      const topicLabel = activeTopicObj
        ? `${subjectMeta.code} · ${activeTopicObj.topicName}`
        : `${subjectMeta.code} · ${subjectMeta.name}`;

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        role: 'user',
        text: trimmed,
        topicLabel,
        createdAt: Date.now(),
      };
      const assistantMsgId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const historyPayload = messages.slice(-20).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: assistantMsgId,
          role: 'model',
          text: '',
          topicLabel,
          createdAt: Date.now(),
        },
      ]);
      setInputValue('');
      setIsStreaming(true);

      const viewerPaperId = viewerContext?.paper?.paperId || viewerContext?.record.paperId || '';
      const viewerQNum =
        viewerContext && 'questionNumber' in viewerContext.record
          ? viewerContext.record.questionNumber
          : '';

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: trimmed,
            history: historyPayload,
            mode,
            topicContext: {
              subjectCode: subjectMeta.code,
              subjectName: subjectMeta.name,
              topicId: activeTopicObj?.topicId || 'ALL',
              topicName: activeTopicObj?.topicName || 'ALL',
              paperGroup: activeTopicObj?.paperGroup || '',
              paperId: viewerPaperId,
              questionNumber: viewerQNum,
              year: viewerContext?.record.year,
              session: viewerContext?.record.session,
              availableTopics: subjectTopics.map((t) => t.topicName),
            },
          }),
        });

        const contentType = response.headers.get('content-type') || '';
        if (!response.ok) {
          let errText = `Chat request failed (HTTP ${response.status}).`;
          if (contentType.includes('application/json')) {
            const errJson = (await response.json().catch(() => null)) as { error?: string } | null;
            if (errJson?.error) errText = errJson.error;
          }
          throw new Error(errText);
        }

        if (!response.body) {
          throw new Error('Streaming response body unavailable.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';

        const processSseBlock = (evt: string) => {
          for (const rawLine of evt.split('\n')) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const jsonPart = line.slice(5).trim();
            if (!jsonPart) continue;
            let payload: {
              chunk?: string;
              done?: boolean;
              error?: string;
            };
            try {
              payload = JSON.parse(jsonPart) as {
                chunk?: string;
                done?: boolean;
                error?: string;
              };
            } catch {
              continue;
            }
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.chunk) {
              accumulated += payload.chunk;
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantMsgId ? { ...m, text: accumulated } : m))
              );
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            if (buffer.trim()) {
              for (const evt of buffer.split('\n\n')) {
                if (evt.trim()) processSseBlock(evt);
              }
            }
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const evt of events) {
            processSseBlock(evt);
          }
        }

        if (!accumulated.trim()) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: 'No response returned. Please try asking again.' }
                : m
            )
          );
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Unable to reach Gemini Tutor.';
        setErrorMessage(msg);
        setMessages((prev) => prev.filter((m) => !(m.id === assistantMsgId && m.text.trim() === '')));
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsStreaming(false);
      }
    },
    [activeTopicObj, isStreaming, messages, mode, subjectMeta, subjectTopics, viewerContext]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(inputValue);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(inputValue);
    }
  };

  const handleClearHistory = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setErrorMessage('');
    setMessages([]);
    try {
      localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => onToggleOpen(true)}
        className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-[60] px-3.5 py-2 rounded-md bg-[#1A4380] hover:bg-[#2255A2] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-xs font-semibold shadow-lg border border-[#2C62B3] dark:border-[#60A5FA] flex items-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer"
        title="Ask Topic Tutor about any syllabus topic"
      >
        <Bot className="w-4 h-4 shrink-0 text-sky-200" />
        <span>Topic Tutor</span>
        {activeTopicObj && (
          <span className="hidden md:inline-block max-w-[160px] truncate text-[11px] font-mono text-blue-100">
            · {activeTopicObj.topicName}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="fixed bottom-3 right-3 sm:bottom-5 sm:right-5 z-[60] w-[calc(100vw-1.5rem)] sm:w-[410px] h-[540px] max-h-[calc(100vh-2rem)] rounded-lg bg-white dark:bg-[#162235] border border-slate-200 dark:border-slate-700/80 shadow-2xl flex flex-col overflow-hidden animate-modal-sheet-reveal">
      {/* Header */}
      <div className="px-4 py-3 bg-[#1A4380] dark:bg-[#192E4F] text-white border-b border-[#2557A3] dark:border-slate-700 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-md bg-[#2558A3] border border-[#427AD0] flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-sky-100" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-semibold truncate">Syllabex Study Tutor</h3>
              <p className="text-[10px] text-blue-100 truncate">
                Cambridge O Level, IGCSE, AS &amp; A Level
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'tutor' ? 'fast' : 'tutor'))}
              title={
                mode === 'tutor'
                  ? 'Standard Tutor Mode — click for Fast mode'
                  : 'Fast Mode — click for Standard Tutor mode'
              }
              className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 border transition whitespace-nowrap cursor-pointer ${
                mode === 'fast'
                  ? 'bg-[#2563EB] text-white border-[#60A5FA]'
                  : 'bg-[#143568] border-[#2C5FB0] text-blue-100 hover:bg-[#2255A2]'
              }`}
            >
              <Zap className="w-3 h-3" />
              <span>{mode === 'fast' ? 'Fast' : 'Tutor'}</span>
            </button>

            <button
              type="button"
              onClick={handleClearHistory}
              disabled={messages.length === 0 && !isStreaming}
              className="p-1.5 rounded text-blue-100 hover:text-white hover:bg-[#2255A2] disabled:opacity-35 transition cursor-pointer"
              title="Clear Chat History"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onToggleOpen(false)}
              className="p-1.5 rounded text-blue-100 hover:text-white hover:bg-[#2255A2] transition cursor-pointer"
              title="Minimize Tutor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Subject & Topic Context Controls */}
        <div className="grid grid-cols-[112px_1fr] gap-1.5">
          <select
            value={selectedSubject}
            onChange={(e) => {
              const nextSubj = e.target.value as SubjectCode;
              setSelectedSubject(nextSubj);
              setSelectedTopicId('ALL');
            }}
            className="px-2 py-1.5 rounded-md bg-[#143568] dark:bg-[#12223C] border border-[#2C5FB0] dark:border-slate-600 text-[11px] font-semibold text-white focus:outline-none focus:border-sky-300"
          >
            {subjectList.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} {s.name}
              </option>
            ))}
          </select>

          <select
            value={selectedTopicId}
            onChange={(e) => setSelectedTopicId(e.target.value)}
            className="px-2 py-1.5 rounded-md bg-[#143568] dark:bg-[#12223C] border border-[#2C5FB0] dark:border-slate-600 text-[11px] font-medium text-white truncate focus:outline-none focus:border-sky-300"
          >
            <option value="ALL">All {subjectMeta.name} Topics</option>
            {subjectTopics.map((t) => (
              <option key={t.topicId} value={t.topicId}>
                {t.topicName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable Thread */}
      <div
        ref={scrollThreadRef}
        className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-3 bg-[#F4F7FC] dark:bg-[#0F172A]"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col justify-between py-2 space-y-4">
            <div className="rounded-lg bg-white dark:bg-[#162235] border border-slate-200 dark:border-slate-700/80 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-[#1A4380] dark:text-white">
                <BookOpen className="w-4 h-4 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
                <span className="text-xs font-semibold">
                  {activeTopicObj
                    ? activeTopicObj.topicName
                    : `${subjectMeta.name} (${subjectMeta.code})`}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Ask any concept question, formula derivation, reaction mechanism, or paste an exam
                question to walk through mark-scheme points step-by-step.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                Quick Prompts
              </p>
              {starterPrompts.map((promptText) => (
                <button
                  key={promptText}
                  type="button"
                  onClick={() => void sendMessage(promptText)}
                  className="w-full text-left px-3 py-2 rounded-lg bg-white dark:bg-[#162235] hover:bg-[#EDF3FC] dark:hover:bg-[#1D2E48] border border-slate-200 dark:border-slate-700/80 hover:border-[#2563EB] dark:hover:border-[#60A5FA] text-xs text-slate-800 dark:text-slate-100 transition flex items-start gap-2 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] mt-0.5 shrink-0" />
                  <span>{promptText}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                {msg.topicLabel && (
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mb-1 px-1 truncate max-w-[90%]">
                    {isUser ? 'You' : 'Topic Tutor'} · {msg.topicLabel}
                  </span>
                )}
                <div
                  className={`max-w-[88%] rounded-lg px-3.5 py-2.5 ${
                    isUser
                      ? 'bg-[#1A4380] text-white dark:bg-[#2563EB] text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap'
                      : 'bg-white dark:bg-[#162235] border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {isUser ? (
                    msg.text
                  ) : msg.text ? (
                    <FormattedChatText text={msg.text} />
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8] dark:text-[#60A5FA]" />
                      Thinking...
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}

        {errorMessage && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      <div className="px-3 text-[11px]">AI guidance · Check answers against the mark scheme.</div>
      <div className="flex gap-2 overflow-x-auto px-3 py-2 shrink-0">
        {[
          'Give me one hint',
          'Explain this question',
          'Why is my answer wrong?',
          'Show steps',
          'Explain marking criteria',
          'Simplify this',
          'Write a similar practice question',
        ].map((label) => (
          <button
            key={label}
            disabled={isStreaming}
            className="text-xs rounded-lg bg-indigo-50 text-indigo-900 px-2 py-2 whitespace-nowrap"
            onClick={() => setInputValue(label + ': ' + inputValue)}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-2.5 bg-white dark:bg-[#162235] border-t border-slate-200 dark:border-slate-700/80 flex items-end gap-2 shrink-0"
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            activeTopicObj
              ? `Ask about ${activeTopicObj.topicName}...`
              : `Ask about ${subjectMeta.name}...`
          }
          className="flex-1 resize-none max-h-24 min-h-[38px] px-3 py-2 rounded-md bg-[#F1F5FA] dark:bg-[#111C2E] border border-slate-200 dark:border-slate-600 text-xs sm:text-sm text-slate-950 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#1A4380] dark:focus:border-[#60A5FA]"
        />
        <button
          type="submit"
          disabled={!inputValue.trim() || isStreaming}
          className="h-[38px] px-3.5 rounded-md bg-[#1A4380] hover:bg-[#2255A2] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white disabled:opacity-45 font-semibold flex items-center justify-center transition shrink-0 cursor-pointer"
          title="Send message"
        >
          {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
}
