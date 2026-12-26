(() => {
  'use strict';

  const REMOTE_STORAGE_KEY = 'prism-xo-remote-v1';
  // IIS only
  const API_URL = './remote-api.asp';
  // end IIS

  window.createPrismRemote = function createPrismRemote(hooks) {
    const remotePanel = document.querySelector('#remotePanel');
    const remoteSetup = document.querySelector('#remoteSetup');
    const remoteRoom = document.querySelector('#remoteRoom');
    const createButton = document.querySelector('#createRemoteButton');
    const markButtons = [...document.querySelectorAll('[data-host-mark]')];
    const remoteStatus = document.querySelector('#remoteStatus');
    const connectionDot = document.querySelector('#connectionDot');
    const roomCode = document.querySelector('#roomCode');
    const remoteRoleText = document.querySelector('#remoteRoleText');
    const remoteFeedback = document.querySelector('#remoteFeedback');
    const levelRequestPanel = document.querySelector('#remoteLevelRequest');
    const levelRequestTitle = document.querySelector('#remoteLevelRequestTitle');
    const levelRequestText = document.querySelector('#remoteLevelRequestText');
    const acceptLevelButton = document.querySelector('#acceptLevelButton');
    const declineLevelButton = document.querySelector('#declineLevelButton');
    const cancelLevelButton = document.querySelector('#cancelLevelButton');
    const inviteWrap = document.querySelector('#inviteWrap');
    const inviteUrlInput = document.querySelector('#inviteUrl');
    const copyButton = document.querySelector('#copyInviteButton');
    const shareButton = document.querySelector('#shareInviteButton');
    const copyFeedback = document.querySelector('#copyFeedback');
    const remoteSetupFeedback = document.querySelector('#remoteSetupFeedback');
    const leaveButton = document.querySelector('#leaveRemoteButton');
    const microphoneButton = document.querySelector('#microphoneButton');
    const voiceStatus = document.querySelector('#voiceStatus');
    const remoteVoiceAudio = document.querySelector('#remoteVoiceAudio');

    let active = false;
    let connected = false;
    let pending = false;
    let selectedHostMark = 'X';
    let session = readSession();
    let roomState = null;
    let pollTimer = 0;
    let polling = false;
    let feedbackTimer = 0;
    // IIS only
    let peerConnection = null;
    let voiceSender = null;
    let localVoiceStream = null;
    let localVoiceTrack = null;
    let iceServers = null;
    let iceConfigRoom = '';
    let voiceOfferEpoch = 0;
    let voiceAnswerEpoch = 0;
    let captureBusy = false;
    let signalingBusy = false;
    let microphoneOn = false;
    let permissionDenied = false;
    let voiceReconnectTimer = 0;

    const voiceSupported = Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);

    // end IIS
    let retryDelay = 1000;
    const cloud = window.createPrismSocket?.({
      onState: applyState,
      onVoice: renderVoice,
      feedback: setFeedback,
      sound: hooks.isSoundEnabled,
      disconnected(code) {
        connected = false;
        if (code === 4001 || code === 4004) {
          session = roomState = null;
          if (code === 4004) saveSession();
          history.replaceState(null, '', location.pathname);
          setFeedback(code === 4001 ? 'Room opened in another tab.' : 'Room expired.', true);
        }
        render();
        schedulePoll(retryDelay);
      }
    });

    function randomHex(byteCount) {
      const values = new Uint8Array(byteCount);
      crypto.getRandomValues(values);
      return [...values].map(value => value.toString(16).padStart(2, '0')).join('');
    }

    function validHex(value, length) {
      return typeof value === 'string' && value.length === length && /^[0-9a-f]+$/i.test(value);
    }

    function readSession() {
      try {
        const saved = JSON.parse(localStorage.getItem(REMOTE_STORAGE_KEY));
        if (!validHex(saved?.room, 16)) return null;
        if (saved.role !== 'spectator' && !validHex(saved?.token, 64)) return null;
        return saved;
      } catch { return null; }
    }

    function saveSession() {
      try {
        if (session) localStorage.setItem(REMOTE_STORAGE_KEY, JSON.stringify(session));
        else localStorage.removeItem(REMOTE_STORAGE_KEY);
      } catch { /* Reconnection storage is optional. */ }
    }

    function setResume(value) {
      if (!session) return;
      session.resume = Boolean(value);
      saveSession();
    }

    async function api(action, values = {}) {
      if (cloud) return cloud.api(action, values);
    // IIS only
      const body = new URLSearchParams({ action, ...values });
      const response = await fetch(API_URL, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body
      });
      let payload;
      try { payload = await response.json(); }
      catch { throw new Error('The remote-game server returned an unreadable response.'); }
      if (!response.ok || !payload.ok) {
        const error = new Error(payload.error || 'The remote-game request failed.');
        error.status = response.status;
        throw error;
      }
      return payload;
    // end IIS
    }

    function isPlayerSession() {
      return session?.role === 'host' || session?.role === 'guest';
    }

    // IIS only
    function encodeSignal(description) {
      const bytes = new TextEncoder().encode(JSON.stringify(description));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    }

    function decodeSignal(value) {
      const binary = atob(value);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return JSON.parse(new TextDecoder().decode(bytes));
    }

    function voiceConnectionState() {
      return peerConnection?.connectionState || peerConnection?.iceConnectionState || 'new';
    }

    // end IIS
    function renderVoice() {
      microphoneButton.hidden = !active;
      if (!active) return;

      if (cloud) {
        const { busy, microphoneOn } = cloud.voice;
        const supported = navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode && window.AudioContext;
        const ready = supported && isPlayerSession() && connected && roomState?.opponentOnline;
        const label = !supported ? 'Voice unavailable in this browser'
          : !ready ? 'Voice requires two connected players'
          : busy ? 'Cancel microphone request' : microphoneOn ? 'Mute microphone' : 'Unmute microphone';
        microphoneButton.disabled = !ready;
        microphoneButton.className = 'icon-button microphone-button ' + (busy ? 'connecting' : microphoneOn ? 'unmuted' : 'muted');
        microphoneButton.setAttribute('aria-pressed', String(microphoneOn));
        microphoneButton.setAttribute('aria-label', label);
        microphoneButton.title = voiceStatus.textContent = label;
        return;
      }
    // IIS only
      let state = 'muted';
      let label = 'Microphone muted';
      let disabled = false;
      if (!voiceSupported) {
        state = 'unavailable';
        label = window.isSecureContext ? 'Voice chat is not supported by this browser' : 'Voice chat requires HTTPS';
        disabled = true;
      } else if (session?.role === 'spectator') {
        state = 'unavailable';
        label = 'Voice chat is available only to the two players';
        disabled = true;
      } else if (permissionDenied) {
        state = 'denied';
        label = 'Microphone permission denied. Check browser site permissions, then try again';
      } else if (captureBusy || (microphoneOn && isPlayerSession() && roomState?.guestJoined && !['connected', 'completed'].includes(voiceConnectionState()))) {
        state = 'connecting';
        label = captureBusy ? 'Requesting microphone access' : 'Microphone on. Voice chat connecting';
      } else if (microphoneOn && localVoiceTrack?.readyState === 'live') {
        state = 'unmuted';
        label = isPlayerSession() && roomState?.guestJoined ? 'Microphone on' : 'Microphone on. Waiting for opponent';
      }

      microphoneButton.classList.remove('muted', 'unmuted', 'connecting', 'unavailable', 'denied');
      microphoneButton.classList.add(state);
      microphoneButton.disabled = disabled;
      microphoneButton.setAttribute('aria-pressed', String(state === 'unmuted' || state === 'connecting'));
      microphoneButton.setAttribute('aria-label', label);
      microphoneButton.title = label;
      voiceStatus.textContent = label;
    // end IIS
    }

    // IIS only
    function stopMicrophone() {
      microphoneOn = false;
      captureBusy = false;
      if (voiceSender) Promise.resolve(voiceSender.replaceTrack(null)).catch(() => {});
      localVoiceStream?.getTracks().forEach(track => track.stop());
      localVoiceStream = null;
      localVoiceTrack = null;
      renderVoice();
    }

    function closePeerConnection() {
      clearTimeout(voiceReconnectTimer);
      voiceReconnectTimer = 0;
      if (peerConnection) {
        peerConnection.ontrack = null;
        peerConnection.onconnectionstatechange = null;
        peerConnection.oniceconnectionstatechange = null;
        peerConnection.close();
      }
      peerConnection = null;
      voiceSender = null;
      remoteVoiceAudio.pause();
      remoteVoiceAudio.srcObject = null;
      renderVoice();
    }

    function cleanupVoice(resetMicrophone = true) {
      closePeerConnection();
      voiceOfferEpoch = 0;
      voiceAnswerEpoch = 0;
      iceServers = null;
      iceConfigRoom = '';
      signalingBusy = false;
      if (resetMicrophone) {
        stopMicrophone();
        permissionDenied = false;
      }
    }

    async function ensureIceServers() {
      if (iceServers && iceConfigRoom === session?.room) return iceServers;
      const payload = await api('voiceconfig', { room: session.room, token: session.token });
      iceServers = Array.isArray(payload.iceServers) ? payload.iceServers : [];
      iceConfigRoom = session.room;
      return iceServers;
    }

    function waitForIceGathering(connection, timeout = 4500) {
      if (connection.iceGatheringState === 'complete') return Promise.resolve();
      return new Promise(resolve => {
        let timer = 0;
        const finish = () => {
          clearTimeout(timer);
          connection.removeEventListener('icegatheringstatechange', check);
          resolve();
        };
        const check = () => { if (connection.iceGatheringState === 'complete') finish(); };
        connection.addEventListener('icegatheringstatechange', check);
        timer = window.setTimeout(finish, timeout);
      });
    }

    async function playRemoteVoice() {
      remoteVoiceAudio.muted = !hooks.isSoundEnabled?.();
      if (remoteVoiceAudio.muted || !remoteVoiceAudio.srcObject) return;
      try { await remoteVoiceAudio.play(); }
      catch { setFeedback('Tap the microphone or speaker control to hear your opponent.', true); }
    }

    async function createPeerConnection(addAudioTransceiver = true) {
      closePeerConnection();
      const configuration = { iceServers: await ensureIceServers(), bundlePolicy: 'max-bundle' };
      const connection = new RTCPeerConnection(configuration);
      peerConnection = connection;
      if (addAudioTransceiver) {
        const transceiver = connection.addTransceiver('audio', { direction: 'sendrecv' });
        voiceSender = transceiver.sender;
        if (localVoiceTrack?.readyState === 'live') await voiceSender.replaceTrack(localVoiceTrack);
      }
      connection.ontrack = event => {
        if (connection !== peerConnection) return;
        remoteVoiceAudio.srcObject = event.streams[0] || new MediaStream([event.track]);
        playRemoteVoice();
      };
      const connectionChanged = () => {
        if (connection !== peerConnection) return;
        renderVoice();
        const state = voiceConnectionState();
        if ((state === 'failed' || state === 'disconnected') && microphoneOn) {
          stopMicrophone();
          setFeedback('Voice disconnected. Your microphone was muted while reconnecting.', true);
        }
        if ((state === 'failed' || state === 'disconnected') && session?.role === 'host' && !voiceReconnectTimer) {
          voiceReconnectTimer = window.setTimeout(() => {
            voiceReconnectTimer = 0;
            if (active && connected && session?.role === 'host') makeVoiceOffer(true);
          }, 2800);
        }
      };
      connection.onconnectionstatechange = connectionChanged;
      connection.oniceconnectionstatechange = connectionChanged;
      return connection;
    }

    async function makeVoiceOffer(restart = false) {
      if (signalingBusy || !active || !connected || session?.role !== 'host' || !roomState?.guestJoined || !roomState?.opponentOnline) return;
      signalingBusy = true;
      renderVoice();
      try {
        const connection = await createPeerConnection();
        const offer = await connection.createOffer({ iceRestart: restart });
        await connection.setLocalDescription(offer);
        await waitForIceGathering(connection);
        if (connection !== peerConnection) return;
        const payload = await api('voice', { room: session.room, token: session.token, kind: 'offer', payload: encodeSignal(connection.localDescription) });
        voiceOfferEpoch = payload.voiceEpoch;
        applyState(payload);
      } catch (error) {
        closePeerConnection();
        setFeedback(`Voice connection could not start: ${error.message}`, true);
      } finally {
        signalingBusy = false;
        renderVoice();
      }
    }

    async function acceptVoiceOffer(encodedOffer, epoch) {
      if (signalingBusy || voiceOfferEpoch === epoch || session?.role !== 'guest') return;
      voiceOfferEpoch = epoch;
      signalingBusy = true;
      renderVoice();
      try {
        const connection = await createPeerConnection(false);
        await connection.setRemoteDescription(decodeSignal(encodedOffer));
        const audioTransceiver = connection.getTransceivers().find(item => item.receiver?.track?.kind === 'audio');
        if (!audioTransceiver) throw new Error('The voice offer did not include an audio channel.');
        audioTransceiver.direction = 'sendrecv';
        voiceSender = audioTransceiver.sender;
        if (localVoiceTrack?.readyState === 'live') await voiceSender.replaceTrack(localVoiceTrack);
        const answer = await connection.createAnswer();
        await connection.setLocalDescription(answer);
        await waitForIceGathering(connection);
        if (connection !== peerConnection) return;
        const payload = await api('voice', { room: session.room, token: session.token, kind: 'answer', epoch, payload: encodeSignal(connection.localDescription) });
        applyState(payload);
      } catch (error) {
        voiceOfferEpoch = 0;
        closePeerConnection();
        setFeedback(`Voice connection could not join: ${error.message}`, true);
      } finally {
        signalingBusy = false;
        renderVoice();
      }
    }

    async function acceptVoiceAnswer(encodedAnswer, epoch) {
      if (signalingBusy || voiceAnswerEpoch === epoch || session?.role !== 'host' || !peerConnection || peerConnection.signalingState !== 'have-local-offer') return;
      voiceAnswerEpoch = epoch;
      try {
        await peerConnection.setRemoteDescription(decodeSignal(encodedAnswer));
      } catch (error) {
        voiceAnswerEpoch = 0;
        setFeedback(`Voice response could not be applied: ${error.message}`, true);
      }
      renderVoice();
    }

    function handleVoiceState(payload) {
      if (!active) return;
      if (!isPlayerSession()) {
        if (peerConnection || localVoiceTrack) cleanupVoice(true);
        renderVoice();
        return;
      }
      const epoch = Number(payload.voiceEpoch) || 0;
      if (session.role === 'guest' && payload.voiceSignalType === 'offer' && payload.voiceSignal) acceptVoiceOffer(payload.voiceSignal, epoch);
      else if (session.role === 'host' && payload.voiceSignalType === 'answer' && payload.voiceSignal) acceptVoiceAnswer(payload.voiceSignal, epoch);
      else if (session.role === 'guest' && epoch > voiceOfferEpoch) {
        voiceOfferEpoch = epoch;
        closePeerConnection();
      }
      if (session.role === 'host' && payload.guestJoined && payload.opponentOnline && !peerConnection && !signalingBusy) makeVoiceOffer();
      renderVoice();
    }

    async function enableMicrophone() {
      if (!voiceSupported || captureBusy || session?.role === 'spectator') return;
      captureBusy = true;
      permissionDenied = false;
      renderVoice();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
        if (!active) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        localVoiceStream?.getTracks().forEach(track => track.stop());
        localVoiceStream = stream;
        localVoiceTrack = stream.getAudioTracks()[0];
        microphoneOn = Boolean(localVoiceTrack);
        if (!localVoiceTrack) throw new Error('No microphone audio track was available.');
        localVoiceTrack.enabled = true;
        localVoiceTrack.addEventListener('ended', () => {
          if (localVoiceTrack?.readyState === 'ended') {
            microphoneOn = false;
            localVoiceStream = null;
            localVoiceTrack = null;
            renderVoice();
          }
        }, { once: true });
        if (voiceSender) await voiceSender.replaceTrack(localVoiceTrack);
        if (session?.role === 'host' && roomState?.guestJoined && !peerConnection) makeVoiceOffer();
        await playRemoteVoice();
      } catch (error) {
        microphoneOn = false;
        if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
          permissionDenied = true;
          setFeedback('Microphone permission was denied. Allow it in browser site settings, then try again.', true);
        } else {
          setFeedback(`Microphone unavailable: ${error.message}`, true);
        }
      } finally {
        captureBusy = false;
        renderVoice();
      }
    }

    function resetVoiceSignal() {
      if (!isPlayerSession()) return;
      api('voice', { room: session.room, token: session.token, kind: 'reset' }).catch(() => {});
    }

    function toggleMicrophone() {
      if (microphoneOn || captureBusy) stopMicrophone();
      else enableMicrophone();
    }

    function setVoiceOutputEnabled(enabled) {
      remoteVoiceAudio.muted = !enabled;
      if (enabled) playRemoteVoice();
    }

    // end IIS
    function baseGameUrl() {
      const path = location.pathname.endsWith('/') ? location.pathname : location.pathname.replace(/[^/]*$/, '');
      return location.origin + path;
    }

    function inviteUrl() {
      if (!session?.inviteToken) return '';
      return `${baseGameUrl()}#join=${session.room}.${session.inviteToken}`;
    }

    function setFeedback(message, isError = false) {
      clearTimeout(feedbackTimer);
      copyFeedback.textContent = message;
      copyFeedback.classList.toggle('error', isError);
      remoteSetupFeedback.textContent = message;
      remoteSetupFeedback.classList.toggle('error', isError);
      remoteFeedback.textContent = message;
      remoteFeedback.classList.toggle('error', isError);
      if (message) feedbackTimer = window.setTimeout(() => {
        copyFeedback.textContent = '';
        remoteSetupFeedback.textContent = '';
        remoteFeedback.textContent = '';
      }, 4200);
    }

    function render() {
      remotePanel.hidden = !active;
      remoteSetup.hidden = !active || Boolean(session);
      remoteRoom.hidden = !active || !session;
      createButton.disabled = pending;
      createButton.textContent = pending ? 'Creating room…' : 'Create remote game';
      markButtons.forEach(button => {
        const selected = button.dataset.hostMark === selectedHostMark;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      if (!session) {
        renderVoice();
        hooks.onStatusChange?.();
        return;
      }

      roomCode.textContent = roomState?.roomCode || session.room.slice(0, 6).toUpperCase();
      connectionDot.className = 'connection-dot';
      if (!connected) {
        connectionDot.classList.add('offline');
        remoteStatus.textContent = 'Reconnecting';
      } else if (session.role === 'host' && !roomState?.guestJoined) {
        connectionDot.classList.add('waiting');
        remoteStatus.textContent = 'Waiting for opponent';
      } else if (session.role === 'spectator') {
        connectionDot.classList.add('online');
        remoteStatus.textContent = 'Watching room';
      } else if (!roomState?.opponentOnline) {
        connectionDot.classList.add('offline');
        remoteStatus.textContent = 'Opponent offline';
      } else {
        connectionDot.classList.add('online');
        remoteStatus.textContent = 'Both players connected';
      }

      const levelText = ` Level ${roomState?.level || 2}.`;
      if (session.role === 'host') remoteRoleText.textContent = `You are ${session.mark}. Your opponent will play ${session.mark === 'X' ? 'O' : 'X'}.${levelText}`;
      else if (session.role === 'guest') remoteRoleText.textContent = `You joined as ${session.mark}. The room creator is ${session.mark === 'X' ? 'O' : 'X'}.${levelText}`;
      else remoteRoleText.textContent = `Both player seats are occupied. You can watch this room live.${levelText}`;

      const requestedLevel = Number(roomState?.requestedLevel) || 0;
      const requestedByMe = roomState?.levelRequestedBy === session.mark;
      levelRequestPanel.hidden = !requestedLevel;
      if (requestedLevel) {
        levelRequestTitle.textContent = requestedByMe ? `Level ${requestedLevel} requested` : `Opponent requests Level ${requestedLevel}`;
        levelRequestText.textContent = requestedByMe
          ? 'Waiting for your opponent. You can cancel this request.'
          : `Accepting will end the current round, keep the match score, and start Level ${requestedLevel} on both devices.`;
      }
      acceptLevelButton.hidden = !requestedLevel || requestedByMe || session.role === 'spectator';
      declineLevelButton.hidden = !requestedLevel || requestedByMe || session.role === 'spectator';
      cancelLevelButton.hidden = !requestedLevel || !requestedByMe || session.role === 'spectator';
      acceptLevelButton.disabled = pending;
      declineLevelButton.disabled = pending;
      cancelLevelButton.disabled = pending;

      inviteWrap.hidden = session.role !== 'host';
      if (session.role === 'host') inviteUrlInput.value = inviteUrl();
      renderVoice();
      hooks.onStatusChange?.();
    }

    function applyState(payload) {
      if (cloud && (!active || !session)) return;
      if (roomState && payload.version < roomState.version) return;
      const previous = roomState;
      roomState = payload;
      connected = true;
      if (session) {
        session.role = payload.role;
        session.mark = payload.mark;
        saveSession();
      }
      render();
      hooks.onState(payload, previous);
      if (cloud) {
        retryDelay = 1000;
        if (!payload.opponentOnline && (cloud.voice.busy || cloud.voice.captureActive)) cloud.mute();
      } else handleVoiceState(payload);
    }

    function schedulePoll(delay) {
      clearTimeout(pollTimer);
      if (!active || !session || (cloud && (cloud.online || !navigator.onLine))) return;
      if (cloud && delay) {
        delay = retryDelay;
        retryDelay = Math.min(30000, retryDelay * 2);
      }
      pollTimer = window.setTimeout(poll, delay);
    }

    async function poll() {
      if (!active || !session || polling || cloud?.online) return;
      polling = true;
      try {
        const payload = await api('state', { room: session.room, token: session.token || '' });
        applyState(payload);
      } catch (error) {
        connected = false;
        if (error.status === 404) {
          setFeedback('This room has expired.', true);
          cloud ? cloud.close() : cleanupVoice(true);
          session = null;
          roomState = null;
          saveSession();
          history.replaceState(null, '', location.pathname);
        }
        render();
      } finally {
        polling = false;
        schedulePoll(document.hidden ? 5000 : 1200);
      }
    }

    async function perform(action, values = {}) {
      if (!session || pending || (cloud && !connected)) return;
      pending = true;
      clearTimeout(pollTimer);
      render();
      try {
        const payload = await api(action, { room: session.room, token: session.token || '', ...values });
        applyState(payload);
      } catch (error) {
        setFeedback(error.message, true);
        schedulePoll(500);
      } finally {
        pending = false;
        render();
        schedulePoll(1200);
      }
    }

    async function createRoom() {
      if (pending) return;
      pending = true;
      render();
      try {
        const room = randomHex(8);
        const hostToken = randomHex(32);
        const inviteToken = randomHex(32);
        const payload = await api('create', {
          room,
          hostToken,
          inviteToken,
          hostMark: selectedHostMark,
          startingPlayer: hooks.getStartingPlayer(),
          level: hooks.getSelectedLevel()
        });
        session = { room, token: hostToken, inviteToken, role: 'host', mark: selectedHostMark, resume: true };
        saveSession();
        applyState(payload);
        hooks.onEnterRemote();
        schedulePoll(1200);
      } catch (error) {
        setFeedback(error.message, true);
      } finally {
        pending = false;
        render();
      }
    }

    async function joinInvitation(room, inviteToken) {
      pending = true;
      active = true;
      hooks.onEnterRemote();
      render();
      try {
        if (cloud && session?.room === room && session.role === 'host') {
          history.replaceState(null, '', location.pathname);
          setResume(true);
          schedulePoll(0);
          return;
        }
        roomState = null;
        const existingGuestToken = session?.room === room && session?.role === 'guest' && validHex(session.token, 64) ? session.token : null;
        const guestToken = existingGuestToken || randomHex(32);
        const payload = await api('join', { room, inviteToken, guestToken });
        session = {
          room,
          token: payload.role === 'guest' ? guestToken : '',
          role: payload.role,
          mark: payload.mark,
          resume: true
        };
        saveSession();
        history.replaceState(null, '', `${location.pathname}?room=${room}`);
        applyState(payload);
        schedulePoll(1200);
      } catch (error) {
        cloud ? cloud.close() : cleanupVoice(true);
        session = null;
        saveSession();
        setFeedback(error.message, true);
      } finally {
        pending = false;
        render();
      }
    }

    async function copyInvitation() {
      const url = inviteUrl();
      if (!url) return;
      try {
        if (navigator.clipboard?.writeText && window.isSecureContext) await navigator.clipboard.writeText(url);
        else {
          inviteUrlInput.focus(); inviteUrlInput.select();
          if (!document.execCommand('copy')) throw new Error('Copy was not available.');
        }
        setFeedback('Invitation link copied.');
      } catch {
        setFeedback('Select the link and copy it manually.', true);
      }
    }

    async function shareInvitation() {
      const url = inviteUrl();
      if (!url) return;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Play Prism XO with me', text: 'Join my private 3D tic-tac-toe game.', url });
          setFeedback('Invitation shared.');
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
      await copyInvitation();
    }

    function activate() {
      const wasActive = active;
      active = true;
      if (!wasActive && !cloud) cleanupVoice(true);
      if (session) setResume(true);
      if (cloud && session) connected = false;
      hooks.onEnterRemote();
      render();
      if (session) schedulePoll(0);
    }

    function deactivate() {
      if (!cloud) resetVoiceSignal();
      cloud ? cloud.close() : cleanupVoice(true);
      active = false;
      connected = false;
      clearTimeout(pollTimer);
      setResume(false);
      render();
    }

    function leaveRoom() {
      clearTimeout(pollTimer);
      if (!cloud) resetVoiceSignal();
      cloud ? cloud.close() : cleanupVoice(true);
      session = null;
      roomState = null;
      connected = false;
      saveSession();
      active = false;
      render();
      history.replaceState(null, '', location.pathname);
      hooks.onLeaveRemote();
    }

    async function start() {
      if (location.protocol === 'file:') {
        const button = document.querySelector('[data-mode="remote"]');
        button.disabled = true;
        button.title = 'Remote play requires a hosted Prism XO server';
        return;
      }
      const joinMatch = location.hash.match(/^#join=([0-9a-f]{16})\.([0-9a-f]{64})$/i);
      if (joinMatch) {
        await joinInvitation(joinMatch[1].toLowerCase(), joinMatch[2].toLowerCase());
        return;
      }
      const roomFromUrl = new URLSearchParams(location.search).get('room');
      if (!session && validHex(roomFromUrl, 16)) session = { room: roomFromUrl.toLowerCase(), token: '', role: 'spectator', mark: '', resume: true };
      if (session?.resume) activate();
    }

    markButtons.forEach(button => button.addEventListener('click', () => {
      selectedHostMark = button.dataset.hostMark;
      render();
    }));
    createButton.addEventListener('click', createRoom);
    microphoneButton.addEventListener('click', cloud ? cloud.toggle : toggleMicrophone);
    document.addEventListener('pointerdown', () => { if (active) cloud ? cloud.unlock() : playRemoteVoice(); }, { passive: true });
    copyButton.addEventListener('click', copyInvitation);
    shareButton.addEventListener('click', shareInvitation);
    leaveButton.addEventListener('click', leaveRoom);
    acceptLevelButton.addEventListener('click', () => perform('level', { decision: 'accept' }));
    declineLevelButton.addEventListener('click', () => perform('level', { decision: 'decline' }));
    cancelLevelButton.addEventListener('click', () => perform('level', { decision: 'cancel' }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && active && session) schedulePoll(0); });
    window.addEventListener('online', () => { if (active && session) schedulePoll(0); });
    window.addEventListener('offline', () => { connected = false; cloud ? cloud.close() : cleanupVoice(true); render(); });
    window.addEventListener('pagehide', () => {
      if (cloud) { cloud.close(); connected = false; return; }
    // IIS only
      if (isPlayerSession() && navigator.sendBeacon) {
        const body = new URLSearchParams({ action: 'voice', room: session.room, token: session.token, kind: 'reset' });
        navigator.sendBeacon(API_URL, body);
      }
      cleanupVoice(true);
    // end IIS
    });

    window.addEventListener('pageshow', event => {
      if (event.persisted && cloud && active && session) schedulePoll(0);
    });

    render();
    return {
      start,
      activate,
      deactivate,
      move(index) {
        if (!roomState || !session) return;
        if (session.role === 'spectator') { setFeedback('This room is in watch-only mode.', true); return; }
        if (roomState.currentPlayer !== session.mark) { setFeedback(`Wait for ${roomState.currentPlayer} to move.`, true); return; }
        setFeedback(`Sending ${session.mark} move...`);
        return perform('move', { cell: index });
      },
      newRound() { return perform('newround'); },
      chooseStarter(starter) { return perform('starter', { starter }); },
      requestLevel(level) { return perform('level', { decision: 'request', level }); },
      clearScore() { return perform('clearscore'); },
      setVoiceOutputEnabled: cloud ? cloud.setSound : setVoiceOutputEnabled,
      snapshot() {
        return {
          active, connected, pending,
          session: session && { role: session.role, mark: session.mark, room: session.room },
          state: roomState,
          voice: cloud ? cloud.voice : {
            microphoneOn,
            captureActive: localVoiceTrack?.readyState === 'live',
            connectionState: voiceConnectionState(),
            remoteTrackCount: remoteVoiceAudio.srcObject?.getAudioTracks().length || 0,
            outputEnabled: !remoteVoiceAudio.muted
          }
        };
      },
      actionLabel() {
        if (!roomState || roomState.winner || !roomState.board.includes('X') && !roomState.board.includes('O')) return 'New round';
        if (!roomState.restartRequestedBy) return 'Request restart';
        if (roomState.restartRequestedBy === session?.mark) return 'Cancel restart';
        return 'Accept restart';
      }
    };
  };
})();
