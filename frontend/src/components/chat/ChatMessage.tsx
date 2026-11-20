/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable react-hooks/preserve-manual-memoization */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, AlertCircle, RefreshCw, Copy, Check, Volume2, Play, Pause, Loader2, Bug, ChevronDown, ChevronRight, Terminal, Download, FileText, FileCode } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from '../../pages/ChatPage.module.css';
import { MessageAttachment } from './MessageAttachment';
import { ThinkingAnimation } from './ThinkingAnimation';
import { useChatStore } from '../../store/chat.store';
import { useAuthStore } from '../../store/auth.store';
import { getUserAvatarUrl, getLoggedInDefaultAvatarUrl, getAnonymousAvatarUrl } from '../../utils/avatar';
import { parseMessageContent } from '../../utils/messageParser';
import { extractThinkingContent as extractThinking, filterThinkingTags as defaultFilterThinkingTags } from '../../utils/thinkingFilter';
import { exportDocument, type ExportFormat } from '../../utils/documentExportService';
import { splitPresentationContent, cleanFallbackTitle } from '../../utils/pptxExporter';
import { SlideDeckPreview } from './SlideDeckPreview';
import { AdSlot } from '../ads/AdSlot';

interface ChatMessageProps {
  message: any;
  index: number;
  markdownComponents: any;
  filterThinkingTags?: (content: string, isStreaming?: boolean) => string;
  onRetry: (index: number, content: string, attachments: any[], id?: string) => void;
  isStreaming?: boolean;
  streamingStatus?: string | null;
  isProcessingVideo?: boolean;
  activeTtsMessageId?: string | null;
  ttsStatus?: 'idle' | 'preparing' | 'playing' | 'paused';
  onPlayTts?: (messageId: string, text: string) => void;
  onStopTts?: () => void;
  isLatestAssistantMessage?: boolean;
}

/** Format tool name for display */
const formatToolName = (type: string): string => {
  switch (type) {
    case 'browser_search':
    case 'browser.search': return 'Searched the Web';
    case 'code_interpreter': return 'Executed Python Code';
    case 'visit_website':
    case 'browser.open': return 'Visited Website';
    case 'web_search': return 'Web Search';
    default: return type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }
};

export const ChatMessageComponent: React.FC<ChatMessageProps> = ({
  message: m,
  index: i,
  markdownComponents,
  filterThinkingTags,
  onRetry,
  isStreaming,
  streamingStatus,
  isProcessingVideo,
  activeTtsMessageId,
  ttsStatus,
  onPlayTts,
  isLatestAssistantMessage,
}) => {
  const navigate = useNavigate();
  const { messages, activeConversation } = useChatStore();
  const { user } = useAuthStore();
  const [userAvatarError, setUserAvatarError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [userReasoningExpanded, setUserReasoningExpanded] = useState<boolean | null>(null);
  const [expandedTools, setExpandedTools] = useState<Set<number | string>>(new Set());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const toggleTool = (e: React.MouseEvent, id: number | string) => {
    e.stopPropagation();
    setExpandedTools(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const messageId = m.id || `msg_${i}`;
  const isPlayingThisTts = activeTtsMessageId === messageId;

  // Document Export state
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [isExporting, setIsExporting] = useState<ExportFormat | null>(null);
  const [dropdownPlacement, setDropdownPlacement] = useState<'up' | 'down'>('down');
  const exportDropdownRef = useRef<HTMLDivElement>(null);
  const exportButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleExportMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!showExportMenu && exportButtonRef.current) {
      const rect = exportButtonRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const dropdownHeight = 200; // estimated dropdown height

      // If close to bottom of screen and there is more room above, open upwards
      if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
        setDropdownPlacement('up');
      } else {
        setDropdownPlacement('down');
      }
    }
    setShowExportMenu(prev => !prev);
  };

  const handleExport = async (format: ExportFormat, theme?: any) => {
    setShowExportMenu(false);
    setIsExporting(format);
    try {
      const headingMatch = filteredContent.match(/^#\s+(.+)$/m)?.[1]?.trim();
      const slideTitle = presentationData?.slideDeck?.title;
      const cleanFallback = cleanFallbackTitle(activeConversation?.title);
      const title = (format === 'pptx' && slideTitle)
        ? slideTitle
        : (headingMatch || slideTitle || cleanFallback || (format === 'pptx' ? 'Presentation' : 'Document'));

      // When exporting PowerPoint, export ONLY the dedicated slide outline so the downloaded presentation
      // contains the exact slides shown in the interactive preview (preventing extra slides from chat preamble)
      const contentToExport = (format === 'pptx' && presentationData?.slideOutline)
        ? presentationData.slideOutline
        : filteredContent;

      const firstSlide = presentationData?.slideDeck?.slides[0];
      const hasTitleLogo = firstSlide?.hasLogoPlaceholder ?? false;
      const titleLogoText = firstSlide?.logoPlaceholderText;

      // Clean watermark-free export: no author, no date watermark header
      await exportDocument(format, contentToExport, {
        title,
        includeMetadata: false,
        theme,
        fallbackLogoUrl: userUploadedImageUrl,
        hasTitleLogo,
        titleLogoText,
      });
    } finally {
      setIsExporting(null);
    }
  };

  // Resolve reasoning: from metadata (saved) or inline <think> tags
  const reasoning = useMemo(() => {
    if (m.metadata?.reasoning) return m.metadata.reasoning;
    if (m.role === 'assistant' && m.content) return extractThinking(m.content);
    return '';
  }, [m.metadata?.reasoning, m.content, m.role]);

  // Resolve executed tools from metadata 
  const executedTools: any[] = m.metadata?.executed_tools || [];
  const hasReasoningBlock = reasoning || executedTools.length > 0;

  // Live timer effect for streaming
  useEffect(() => {
    let interval: any;
    if (isStreaming) {
      interval = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isStreaming]);

  // Final saved duration fallback if stream ended
  const savedDuration = m.metadata?.durationSeconds || elapsedSeconds;

  // Auto-expand reasoning during active streaming, or preserve explicit user toggle
  const reasoningOpen = userReasoningExpanded !== null
    ? userReasoningExpanded
    : Boolean(isStreaming && hasReasoningBlock);

  const formatTimer = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`;
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}m ${s}s`;
  };

  const handleReportBug = () => {
    const errorText = m.content || m.metadata?.originalError || 'Chat request failed';
    const usedModel = m.metadata?.model || (activeConversation as any)?.model || 'AI Model';
    const errorCode = m.metadata?.code;
    const rawTitle = `[Chat] ${usedModel}: ${errorText}${errorCode ? ` (${errorCode})` : ''}`;
    const bugTitle = rawTitle.length > 80 ? rawTitle.substring(0, 77) + '...' : rawTitle;

    const prevUserMsg = messages.slice(0, i).reverse().find((msg: any) => msg.role === 'user');
    const userPrompt = prevUserMsg?.content || '';

    const errorDetails = [
      `### Chat Error Report`,
      `- **Model**: ${usedModel}`,
      `- **Error Message**: ${errorText}`,
      m.metadata?.originalError && m.metadata.originalError !== errorText ? `- **Original Error**: ${m.metadata.originalError}` : null,
      errorCode ? `- **Error Code**: ${errorCode}` : null,
      `- **Timestamp**: ${new Date(m.metadata?.timestamp || Date.now()).toISOString()}`,
      userPrompt ? `- **User Prompt**: "${userPrompt.slice(0, 300)}"` : null,
      `- **Browser / Client**: ${navigator.userAgent.slice(0, 140)}`,
    ].filter(Boolean).join('\n');

    const reproductionSteps = [
      `1. Open Chat interface`,
      `2. Selected Model: ${usedModel}`,
      userPrompt ? `3. Sent prompt: "${userPrompt.slice(0, 150)}"` : `3. Sent message in conversation`,
      `4. Request failed with error: "${errorText}"${errorCode ? ` [Code: ${errorCode}]` : ''}`,
    ].join('\n');

    navigate('/feature-request?category=bug_report', {
      state: {
        category: 'bug_report',
        title: bugTitle,
        description: errorDetails,
        stepsToReproduce: reproductionSteps,
        priority: 'high_impact',
      },
    });
  };

  // Normalize message content in case it has raw JSON parts from multimodal frames
  const parsedContent = useMemo(() => {
    return parseMessageContent(m.content, { role: m.role });
  }, [m.content, m.role]);

  // Combine metadata attachments with any attachments extracted from content
  const allAttachments = useMemo(() => {
    const existing = m.metadata?.attachments || [];
    if (!parsedContent.injectedAttachments.length) return existing;
    const existingUrls = new Set(existing.map((a: any) => a.url));
    return [
      ...existing,
      ...parsedContent.injectedAttachments.filter(a => !existingUrls.has(a.url))
    ];
  }, [m.metadata?.attachments, parsedContent.injectedAttachments]);

  const displayContent = parsedContent.cleanText;
  const activeFilter = filterThinkingTags || defaultFilterThinkingTags;
  // User messages are verbatim — never strip thinking or HTML tags from user input!
  const filteredContent = m.role === 'assistant'
    ? activeFilter(displayContent, isStreaming)
    : displayContent;
  const trimmedContent = (filteredContent || '').trim();

  // Dedicated Interactive Presentation Deck & Conversational Guidance Split
  const presentationData = useMemo(() => {
    if (m.role !== 'assistant' || isStreaming) return null;
    const split = splitPresentationContent(filteredContent, activeConversation?.title);
    return split.hasPresentation ? split : null;
  }, [m.role, isStreaming, filteredContent, activeConversation?.title]);

  // Look for any user-uploaded image in the conversation history to safely resolve logos
  const userUploadedImageUrl = useMemo(() => {
    if (m.role !== 'assistant') return undefined;
    const userMessages = messages.slice(0, i).reverse().filter(msg => msg.role === 'user');
    for (const uMsg of userMessages) {
      const atts = uMsg.metadata?.attachments || [];
      const imgAtt = atts.find((a: any) =>
        a.type === 'image' ||
        a.type?.startsWith('image/') ||
        /\.(png|jpe?g|gif|svg|webp|ico)$/i.test(a.name || a.url)
      );
      if (imgAtt?.url) return imgAtt.url;
    }
    return undefined;
  }, [messages, i, m.role]);

  const [showTextOutline, setShowTextOutline] = useState(false);

  // If text is empty or is merely a placeholder dot with attachments, suppress rendering markdown
  const shouldRenderMarkdown = trimmedContent !== '' && !(allAttachments.length > 0 && (trimmedContent === '.' || trimmedContent === '...'));

  // Whether the message is actively in the "thinking" / reasoning phase
  const isThinking = Boolean(
    isStreaming && (
      (!m.content || !m.content.trim()) ||
      Boolean(hasReasoningBlock && (!trimmedContent || trimmedContent.length === 0 || reasoningOpen)) ||
      streamingStatus?.toLowerCase().includes('think')
    )
  );

  const isPro = user?.plan_type === 'pro';

  // Ad display logic:
  // - Pro: ONLY show ad when the AI is thinking (disappears during streaming and completed response)
  // - Anonymous / Free / Starter:
  //   - Show when thinking
  //   - Continue showing while streaming
  //   - Stay mounted under Read/Copy/Export on the latest assistant message
  const shouldShowChatAd = useMemo(() => {
    if (m.role !== 'assistant' || m.metadata?.error) return false;

    if (isPro) {
      return isThinking;
    }

    if (isStreaming) {
      return true;
    }

    return Boolean(isLatestAssistantMessage);
  }, [m.role, m.metadata?.error, isPro, isThinking, isStreaming, isLatestAssistantMessage]);

  const handleCopy = async () => {
    try {
      const textToCopy = shouldRenderMarkdown
        ? filteredContent
        : allAttachments.map((a: any) => a.name).filter(Boolean).join(', ');
      if (textToCopy) {
        await navigator.clipboard.writeText(textToCopy);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch (err) {
      console.error('Failed to copy text:', err);
    }
  };

  return (
    <div
      className={`${styles.messageRow} ${m.role === 'user' ? styles.user : ''} ${isStreaming ? styles.streamingRow : ''} ${showExportMenu ? styles.activeExportRow : ''}`}
    >
      <div className={`${styles.avatar} ${m.role === 'assistant' ? styles.ai : ''}`}>
        {m.role === 'assistant' ? (
          <Bot size={20} />
        ) : (
          <img
            src={userAvatarError ? (user ? getLoggedInDefaultAvatarUrl(user.id) : getAnonymousAvatarUrl()) : getUserAvatarUrl(user)}
            alt="User"
            className={styles.chatUserAvatar}
            referrerPolicy="no-referrer"
            onError={() => setUserAvatarError(true)}
          />
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
        <div className={`${styles.bubble} ${m.role === 'assistant' ? styles.ai : styles.user} ${m.metadata?.error ? styles.error : ''} ${isStreaming ? styles.streaming : ''}`}>
          <div
            className={styles.markdown}
            style={m.metadata?.mode === 'voice' ? { fontStyle: 'italic' } : {}}
          >
            {isStreaming && (!m.content || !m.content.trim()) && !hasReasoningBlock ? (
              <ThinkingAnimation status={streamingStatus} isVideo={isProcessingVideo} />
            ) : (
            <>
              {allAttachments && allAttachments.length > 0 && (
                <MessageAttachment attachments={allAttachments} hasText={shouldRenderMarkdown} />
              )}

              {/* ─── Perplexity-Style Unified Reasoning Section ─── */}
              {m.role === 'assistant' && hasReasoningBlock && (
                <div className={styles.reasoningSection}>
                  <button
                    className={styles.collapsibleHeader}
                    onClick={() => setUserReasoningExpanded(!reasoningOpen)}
                    style={{ paddingLeft: 0, paddingBottom: 4 }}
                  >
                    <span className={styles.collapsibleLabel} style={{ fontWeight: 400, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      {(() => {
                        const hasTools = executedTools && executedTools.length > 0;
                        if (isStreaming) {
                          return hasTools ? 'Working...' : 'Thinking...';
                        }
                        const durationText = savedDuration > 0 ? ` for ${formatTimer(savedDuration)}` : '';
                        return hasTools ? `Worked${durationText}` : `Thought${durationText}`;
                      })()}
                    </span>
                    {reasoningOpen ? <ChevronDown size={14} style={{ opacity: 0.6 }} /> : <ChevronRight size={14} style={{ opacity: 0.6 }} />}
                  </button>

                  {reasoningOpen && (
                    <div className={styles.collapsibleContent}>
                      {reasoning && (
                        <div className={styles.reasoningText} style={{ marginBottom: executedTools.length ? '12px' : '0' }}>
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                            {reasoning}
                          </ReactMarkdown>
                        </div>
                      )}

                      {executedTools.map((tool: any, idx: number) => {
                        const toolName = tool.name || tool.type || tool;
                        const toolInput = tool.input || tool.arguments || tool.results?.code;
                        const toolOutput = tool.output || tool.results?.output;
                        // Use string index if index missing
                        const toolId = tool.index !== undefined ? tool.index : idx;
                        const isExpanded = expandedTools.has(toolId);

                        return (
                          <div key={idx} className={styles.toolEntry} style={{ marginBottom: '8px' }}>
                            <div
                              className={styles.toolEntryHeader}
                              onClick={(e) => toggleTool(e, toolId)}
                              style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}
                            >
                              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', color: 'var(--text-secondary)' }}>
                                <Terminal size={14} style={{ opacity: 0.8 }} />
                                <span style={{ fontSize: '0.8rem' }}>{formatToolName(toolName)}</span>
                              </div>
                              {isExpanded ? <ChevronDown size={13} style={{ opacity: 0.5 }} /> : <ChevronRight size={13} style={{ opacity: 0.5 }} />}
                            </div>

                            {isExpanded && (
                              <div style={{ marginTop: '8px' }}>
                                {toolInput && (
                                  <pre className={styles.toolCode}>{typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput, null, 2)}</pre>
                                )}
                                {toolOutput && (
                                  <pre className={styles.toolOutput}>{typeof toolOutput === 'string' ? toolOutput.slice(0, 2000) : JSON.stringify(toolOutput, null, 2).slice(0, 2000)}</pre>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {m.role === 'assistant' && m.metadata?.error ? (
                <div className={styles.errorBubbleContent}>
                  <div className={styles.errorHeader}>
                    <AlertCircle size={16} />
                    <span>Request Failed</span>
                  </div>
                  <p className={styles.errorText}>{m.content}</p>
                  <div className={styles.errorContainer}>
                    <button
                      type="button"
                      className={styles.retryButton}
                      onClick={() => onRetry(i, m.content, m.metadata?.attachments || [], m.id)}
                    >
                      <RefreshCw size={14} />
                      Retry Message
                    </button>
                    <button
                      type="button"
                      className={styles.reportBugButton}
                      onClick={handleReportBug}
                      title="Report this error to help improve Sree Ai"
                    >
                      <Bug size={14} />
                      Report This Bug/Error
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Presentation Message with Integrated Top/Bottom AI Guidance */}
                  {presentationData ? (
                    <>
                      {/* Top Conversational Guidance Text (if present) */}
                      {presentationData.topText && (
                        <div className={styles.presentationTopText}>
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={markdownComponents}
                          >
                            {presentationData.topText}
                          </ReactMarkdown>
                        </div>
                      )}

                      {/* Dedicated Interactive 1:1 Presentation Slide Carousel */}
                      <SlideDeckPreview
                        slideDeck={presentationData.slideDeck!}
                        onDownload={(format, theme) => handleExport(format, theme)}
                        isExporting={isExporting === 'pptx'}
                        fallbackLogoUrl={userUploadedImageUrl}
                      />

                      {/* Collapsible Slide Markdown Outline Toggle */}
                      <div className={styles.slideDeckToggleRow}>
                        <button
                          type="button"
                          className={styles.slideDeckToggleBtn}
                          onClick={() => setShowTextOutline(!showTextOutline)}
                          aria-expanded={showTextOutline}
                          title={showTextOutline ? 'Collapse slide markdown outline' : 'Expand full slide markdown text'}
                        >
                          <FileText size={13} />
                          <span>{showTextOutline ? 'Hide slide text outline' : 'View slide text outline'}</span>
                          {showTextOutline ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      </div>

                      {/* Collapsible Slide Outline (Only the slides, without duplicating top/bottom text) */}
                      {showTextOutline && (
                        <div className={styles.presentationOutlineContent}>
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={markdownComponents}
                          >
                            {presentationData.slideOutline}
                          </ReactMarkdown>
                        </div>
                      )}

                      {/* Bottom Conversational Guidance Text (if present) */}
                      {presentationData.bottomText && (
                        <div className={styles.presentationBottomText}>
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={markdownComponents}
                          >
                            {presentationData.bottomText}
                          </ReactMarkdown>
                        </div>
                      )}
                    </>
                  ) : (
                    shouldRenderMarkdown && (
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={markdownComponents}
                      >
                        {filteredContent}
                      </ReactMarkdown>
                    )
                  )}

                  {m.metadata?.interrupted && (
                    <div className={styles.interruptedTag}>
                      <AlertCircle size={12} />
                      <span>Interrupted</span>
                    </div>
                  )}

                  {m.role === 'assistant' && !isStreaming && (
                    <div className={styles.responseActions}>
                      {onPlayTts && (
                        <button
                          className={`${styles.actionBtn} ${isPlayingThisTts ? styles.playing : ''}`}
                          onClick={() => onPlayTts?.(messageId, filteredContent)}
                        >
                          {isPlayingThisTts ? (
                            <>
                              {ttsStatus === 'preparing' && <Loader2 size={15} className={styles.spinner} />}
                              {ttsStatus === 'playing' && <Pause size={15} />}
                              {ttsStatus === 'paused' && <Play size={15} />}
                              {(!ttsStatus || ttsStatus === 'idle') && <Volume2 size={15} />}
                            </>
                          ) : (
                            <Volume2 size={15} />
                          )}
                          <span>
                            {isPlayingThisTts ? (
                              <>
                                {ttsStatus === 'preparing' && 'Preparing'}
                                {ttsStatus === 'playing' && 'Pause'}
                                {ttsStatus === 'paused' && 'Play'}
                                {(!ttsStatus || ttsStatus === 'idle') && 'Read'}
                              </>
                            ) : (
                              'Read'
                            )}
                          </span>
                        </button>
                      )}
                      <button className={styles.actionBtn} onClick={handleCopy}>
                        {copied ? <Check size={15} /> : <Copy size={15} />}
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                      </button>

                      <div className={styles.exportWrapper} ref={exportDropdownRef}>
                        <button
                          ref={exportButtonRef}
                          type="button"
                          className={`${styles.actionBtn} ${showExportMenu ? styles.active : ''}`}
                          onClick={toggleExportMenu}
                          title="Export as Word (.docx), PDF (.pdf), or Markdown (.md)"
                          aria-label="Export document"
                        >
                          {isExporting ? <Loader2 size={14} className={styles.spinner} /> : <Download size={14} />}
                          <span>Export</span>
                          <ChevronDown size={12} className={showExportMenu ? styles.chevronOpen : ''} />
                        </button>

                        {showExportMenu && (
                          <div className={`${styles.exportDropdown} ${dropdownPlacement === 'up' ? styles.openUp : styles.openDown}`}>
                            <button
                              type="button"
                              className={styles.exportDropdownItem}
                              onClick={() => handleExport('docx')}
                              disabled={isExporting !== null}
                            >
                              <span className={styles.exportItemLabel}>
                                <FileText size={15} className={styles.docxIcon} />
                                <span>Word Document</span>
                              </span>
                              <span className={styles.exportBadge}>.docx</span>
                            </button>

                            <button
                              type="button"
                              className={styles.exportDropdownItem}
                              onClick={() => handleExport('pdf')}
                              disabled={isExporting !== null}
                            >
                              <span className={styles.exportItemLabel}>
                                <FileText size={15} className={styles.pdfIcon} />
                                <span>PDF Document</span>
                              </span>
                              <span className={styles.exportBadge}>.pdf</span>
                            </button>

                            <button
                              type="button"
                              className={styles.exportDropdownItem}
                              onClick={() => handleExport('md')}
                              disabled={isExporting !== null}
                            >
                              <span className={styles.exportItemLabel}>
                                <FileCode size={15} className={styles.mdIcon} />
                                <span>Markdown</span>
                              </span>
                              <span className={styles.exportBadge}>.md</span>
                            </button>

                            <div className={styles.exportCreditNote}>
                              1 download credit for Word & PDF
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* ─── Ad Placement: DIRECTLY UNDER .bubble (UNDER the square rotater & UNDER Read/Copy/Export) ─── */}
      {m.role === 'assistant' && shouldShowChatAd && (
        <AdSlot
          format="chat-response"
          placement={isStreaming ? (isThinking ? "chat-response-thinking" : "chat-response-streaming") : "chat-response-actions"}
          isThinking={isThinking}
          isStreaming={isStreaming}
          style={{ marginTop: 8, width: '100%', maxWidth: 740 }}
        />
      )}
    </div>
      {m.role === 'user' && !isStreaming && (
        <button
          className={styles.userCopyButton}
          onClick={handleCopy}
          title={copied ? "Copied!" : "Copy prompt"}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      )}
    </div>
  );
};

export const ChatMessage = React.memo(ChatMessageComponent, (prevProps, nextProps) => {
  return (
    prevProps.message.content === nextProps.message.content &&
    prevProps.message.role === nextProps.message.role &&
    JSON.stringify(prevProps.message.metadata) === JSON.stringify(nextProps.message.metadata) &&
    prevProps.index === nextProps.index &&
    prevProps.isStreaming === nextProps.isStreaming &&
    prevProps.streamingStatus === nextProps.streamingStatus &&
    prevProps.isProcessingVideo === nextProps.isProcessingVideo &&
    prevProps.activeTtsMessageId === nextProps.activeTtsMessageId &&
    prevProps.ttsStatus === nextProps.ttsStatus &&
    prevProps.isLatestAssistantMessage === nextProps.isLatestAssistantMessage
  );
});
