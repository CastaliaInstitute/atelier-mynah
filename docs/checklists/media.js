import { startHandsFree } from "./hands-free.js?v=10";

const sampleRate = 16000;
const maxRecordingMs = 20000;

async function toLinear16(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * sampleRate), sampleRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    return encodeSamples(samples);
  } finally {
    await context.close();
  }
}

function encodeSamples(samples) {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((value, index) => {
    const clamped = Math.max(-1, Math.min(1, value));
    view.setInt16(index * 2, clamped * (clamped < 0 ? 32768 : 32767), true);
  });
  const bytes = new Uint8Array(view.buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}

async function encodeCommand(frames, rate) {
  const length = frames.reduce((total, frame) => total + frame.length, 0);
  const samples = new Float32Array(length);
  let offset = 0;
  for (const frame of frames) {
    samples.set(frame, offset);
    offset += frame.length;
  }
  if (rate === sampleRate) return encodeSamples(samples);
  const offline = new OfflineAudioContext(1, Math.ceil(length * sampleRate / rate), sampleRate);
  const source = offline.createBufferSource();
  source.buffer = new AudioBuffer({ length, sampleRate: rate });
  source.buffer.copyToChannel(samples, 0);
  source.connect(offline.destination);
  source.start();
  return encodeSamples((await offline.startRendering()).getChannelData(0));
}

function stop(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function setupMedia({ status, sendVoice, onChange }) {
  const microphone = document.getElementById("microphone");
  const handsFree = document.getElementById("hands-free");
  const listeningState = document.getElementById("listening-state");
  const reply = document.getElementById("voice-reply");
  const play = document.getElementById("play-reply");
  const camera = document.getElementById("camera");
  const dialog = document.getElementById("camera-dialog");
  const cameraStatus = document.getElementById("camera-status");
  const video = document.getElementById("camera-preview");
  const photo = document.getElementById("camera-photo");
  const shutter = document.getElementById("take-photo");
  const flip = document.getElementById("switch-camera");
  const retake = document.getElementById("retake-photo");
  const save = document.getElementById("save-photo");
  let audioStream;
  let videoStream;
  let recorder;
  let limit;
  let photoUrl;
  let facingMode = "environment";
  let voiceGeneration = 0;
  let cameraGeneration = 0;
  let listener;
  let voiceBusy = false;

  function clearPhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = undefined;
    save.removeAttribute("href");
    photo.hidden = retake.hidden = save.hidden = true;
    video.hidden = shutter.hidden = flip.hidden = false;
  }

  async function openCamera() {
    const turn = ++cameraGeneration;
    stop(videoStream);
    clearPhoto();
    shutter.disabled = flip.disabled = true;
    cameraStatus.hidden = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: false });
      if (turn !== cameraGeneration || !dialog.open) return stop(stream);
      videoStream = stream;
      video.srcObject = stream;
      await video.play();
      if (turn === cameraGeneration && dialog.open) shutter.disabled = false;
    } catch {
      if (turn !== cameraGeneration || !dialog.open) return;
      cameraStatus.textContent = "Camera unavailable. Check this site’s camera permission.";
      cameraStatus.hidden = false;
    } finally {
      if (turn === cameraGeneration) flip.disabled = false;
    }
  }

  camera.onclick = () => {
    dialog.showModal();
    void openCamera();
  };
  dialog.onclose = () => {
    cameraGeneration++;
    stop(videoStream);
    video.srcObject = null;
    clearPhoto();
  };
  flip.onclick = () => {
    facingMode = facingMode === "environment" ? "user" : "environment";
    void openCamera();
  };
  shutter.onclick = () => {
    if (!video.videoWidth) return;
    photo.width = video.videoWidth;
    photo.height = video.videoHeight;
    photo.getContext("2d").drawImage(video, 0, 0);
    stop(videoStream);
    video.hidden = shutter.hidden = flip.hidden = true;
    photo.hidden = retake.hidden = false;
    const turn = cameraGeneration;
    photo.toBlob((file) => {
      if (!file || !dialog.open || cameraGeneration !== turn) return;
      photoUrl = URL.createObjectURL(file);
      save.href = photoUrl;
      save.hidden = false;
    }, "image/jpeg", .9);
  };
  retake.onclick = () => void openCamera();

  function resetMic() {
    clearTimeout(limit);
    stop(audioStream);
    microphone.setAttribute("aria-pressed", "false");
    microphone.textContent = "Talk to Mynah";
  }

  async function playVoice(audio, source) {
    const result = await sendVoice(audio, source);
    if (source === "wake" && !listener) return;
    status(result.reply);
    if (result.audioBase64) {
      reply.src = `data:audio/mpeg;base64,${result.audioBase64}`;
      play.hidden = false;
      await reply.play().catch(() => {});
    }
    await onChange();
  }

  function stopListening() {
    listener?.abort();
    listener = undefined;
    handsFree.setAttribute("aria-pressed", "false");
    handsFree.textContent = "Enable hands-free";
    listeningState.textContent = "";
  }

  handsFree.onclick = async () => {
    if (listener) {
      stopListening();
      return;
    }
    const controller = new AbortController();
    listener = controller;
    handsFree.setAttribute("aria-pressed", "true");
    handsFree.textContent = "Stop listening";
    listeningState.textContent = "Starting wake-word detection…";
    const idle = () => { listeningState.textContent = "Listening for “Mynah”"; };
    const failed = (error) => {
      if (listener !== controller) return;
      stopListening();
      status(error.message || "Hands-free listening is unavailable on this device.", true);
    };
    try {
      await startHandsFree({
        signal: controller.signal,
        isBusy: () => voiceBusy || !reply.paused,
        onWake: () => { listeningState.textContent = "Mynah heard you. Say your chore."; },
        onIdle: idle,
        onError: failed,
        onCommand: async (frames, rate) => {
          voiceBusy = true;
          listeningState.textContent = "Sending your voice command…";
          try {
            const audio = await encodeCommand(frames, rate);
            if (listener === controller) await playVoice(audio, "wake");
          } catch (error) {
            if (listener === controller) status(error.message, true);
          } finally {
            voiceBusy = false;
            if (listener === controller) idle();
          }
        },
      });
      if (listener === controller) idle();
    } catch (error) {
      failed(error);
    }
  };

  play.onclick = () => { void reply.play().catch(() => status("Audio playback is unavailable.", true)); };
  microphone.onclick = async () => {
    if (recorder?.state === "recording") {
      recorder.stop();
      return;
    }
    if (voiceBusy) return;
    voiceBusy = true;
    const turn = ++voiceGeneration;
    microphone.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (turn !== voiceGeneration) return stop(stream);
      audioStream = stream;
      recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        voiceGeneration++;
        resetMic();
        voiceBusy = false;
        microphone.disabled = false;
        status("The microphone stopped recording. Try again.", true);
      };
      recorder.onstop = async () => {
        if (turn !== voiceGeneration) return;
        resetMic();
        microphone.disabled = true;
        status("Sending your voice command…");
        try {
          const audio = await toLinear16(new Blob(chunks, { type: recorder.mimeType }));
          if (turn !== voiceGeneration) return;
          await playVoice(audio, "manual");
        } catch (error) {
          if (turn === voiceGeneration) status(error.message, true);
        } finally {
          if (turn === voiceGeneration) {
            voiceBusy = false;
            microphone.disabled = false;
          }
        }
      };
      recorder.start();
      microphone.setAttribute("aria-pressed", "true");
      microphone.textContent = "Stop & send";
      status("Recording…");
      microphone.disabled = false;
      limit = setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, maxRecordingMs);
    } catch {
      if (turn !== voiceGeneration) return;
      resetMic();
      voiceBusy = false;
      microphone.disabled = false;
      status("Microphone unavailable. Check this site’s microphone permission.", true);
    }
  };

  return {
    close() {
      stopListening();
      voiceGeneration++;
      voiceBusy = false;
      if (recorder?.state === "recording") recorder.stop();
      resetMic();
      microphone.disabled = false;
      reply.pause();
      reply.removeAttribute("src");
      play.hidden = true;
      if (dialog.open) dialog.close();
    },
  };
}
