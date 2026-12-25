import React, { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { createPortal, createRoot } from 'react-dom/client';
import { BotAvatar } from 'bot-avatars';
import { BorderBeam } from 'border-beam';
import { ThinkingOrb } from 'thinking-orbs';
import { VoiceBeam } from 'voice-glow';

// The heavier Gooey, Metal and Image effects load only when the user opens
// EV's Visual Effects screen.
const VisualEffectsLab = React.lazy(() => import('./assistant-effects-lab.jsx'));

function ComposerEffects({ assistantState, voiceState, reduced }) {
  const [focused, setFocused] = useState(false);
  const target = document.getElementById('ev-composer-effects-root');

  useEffect(() => {
    const composer = document.querySelector('.composer');
    if (!composer) return undefined;
    const onFocus = () => setFocused(true);
    const onBlur = () => window.setTimeout(() => {
      setFocused(composer.contains(document.activeElement));
    }, 0);
    composer.addEventListener('focusin', onFocus);
    composer.addEventListener('focusout', onBlur);
    return () => {
      composer.removeEventListener('focusin', onFocus);
      composer.removeEventListener('focusout', onBlur);
    };
  }, []);

  if (!target) return null;
  const busy = assistantState === 'solving';
  const active = (focused || busy || voiceState.active) && !reduced;
  const level = voiceState.active ? (voiceState.listening ? 0.72 : 0.34) : (busy ? 0.2 : 0);

  return createPortal(<>
    <BorderBeam
      className="ev-composer-border-beam"
      size="md"
      colorVariant="ocean"
      theme="dark"
      strength={active ? 0.86 : 0.3}
      active={active}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <span className="ev-composer-beam-proxy" />
    </BorderBeam>
    <VoiceBeam
      className="ev-composer-voice-beam"
      type="default"
      theme="dark"
      level={level}
      processing={busy}
      paused={!active}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <span className="ev-composer-voice-proxy" />
    </VoiceBeam>
  </>, target);
}

function AssistantPortals({ assistantState, voiceState, reduced }) {
  const avatarTarget = document.getElementById('ev-avatar-root');
  const thinkingTarget = document.getElementById('ev-thinking-root');
  const busy = assistantState === 'solving';
  const orbState = busy ? 'solving' : voiceState.listening ? 'listening' : 'working';
  const avatarState = busy || voiceState.active ? 'working' : 'default';
  return <>
    {avatarTarget && createPortal(
      <BotAvatar type="ghost" face="eyes" state={avatarState} size={36} seed={0.37} theme="dark" aria-label={`EV assistant avatar, ${avatarState}`} />,
      avatarTarget
    )}
    {thinkingTarget && createPortal(
      busy || voiceState.active ? <div className="ev-thinking-indicator" role="status" aria-live="polite">
        <ThinkingOrb state={orbState} size={20} theme="dark" speed={0.95} />
        <span>{busy ? 'EV is thinking…' : voiceState.listening ? 'EV is listening…' : 'EV voice mode is active'}</span>
      </div> : null,
      thinkingTarget
    )}
    <ComposerEffects assistantState={assistantState} voiceState={voiceState} reduced={reduced} />
  </>;
}

function EVEffectsRuntime({ panelOpen = false }) {
  const reduced = useReducedMotion();
  const [assistantState, setAssistantState] = useState(() => window.evAssistantState || 'idle');
  const [voiceState, setVoiceState] = useState(() => window.evVoiceState || { active: false, listening: false, message: '' });

  useEffect(() => {
    const onAssistant = event => setAssistantState(event.detail?.state || 'idle');
    const onVoice = event => setVoiceState(event.detail || { active: false, listening: false, message: '' });
    window.addEventListener('ev:assistant-state', onAssistant);
    window.addEventListener('ev:voice-state', onVoice);
    return () => {
      window.removeEventListener('ev:assistant-state', onAssistant);
      window.removeEventListener('ev:voice-state', onVoice);
    };
  }, []);

  return <>
    <AssistantPortals assistantState={assistantState} voiceState={voiceState} reduced={reduced} />
    {panelOpen && <React.Suspense fallback={<div className="ev-effects-loading" role="status">Loading EV visual effects…</div>}>
      <VisualEffectsLab assistantState={assistantState} voiceState={voiceState} ThinkingOrb={ThinkingOrb} BorderBeam={BorderBeam} VoiceBeam={VoiceBeam} BotAvatar={BotAvatar} />
    </React.Suspense>}
  </>;
}

let effectsRoot = null;
export function mountEVEffects(options = {}) {
  const target = document.getElementById('ev-effects-react-root');
  if (!target) return null;
  const panel = document.getElementById('ev-effects-panel');
  const panelOpen = typeof options.panelOpen === 'boolean' ? options.panelOpen : Boolean(panel && !panel.hidden);
  if (!effectsRoot) effectsRoot = createRoot(target);
  effectsRoot.render(<React.StrictMode><EVEffectsRuntime panelOpen={panelOpen} /></React.StrictMode>);
  document.body.classList.add('ev-effects-ready');
  return effectsRoot;
}
