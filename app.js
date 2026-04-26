// Harmonium Web App
// Screen angle controls bellows (air flow), keyboard plays notes

class Harmonium {
    constructor() {
        this.audioContext = null;
        this.isStarted = false;
        this.airFlow = 0; // 0 to 1, controlled by screen angle
        this.activeNotes = new Map(); // Currently playing notes

        // Note frequencies (Hz)
        this.noteFrequencies = {
            'C4': 261.63,
            'C#4': 277.18,
            'D4': 293.66,
            'D#4': 311.13,
            'E4': 329.63,
            'F4': 349.23,
            'F#4': 369.99,
            'G4': 392.00,
            'G#4': 415.30,
            'A4': 440.00,
            'A#4': 466.16,
            'B4': 493.88,
            'C5': 523.25,
            'C#5': 554.37,
            'D5': 587.33
        };

        // Keyboard to note mapping
        this.keyMap = {
            'a': 'C4', 'w': 'C#4',
            's': 'D4', 'e': 'D#4',
            'd': 'E4',
            'f': 'F4', 't': 'F#4',
            'g': 'G4', 'y': 'G#4',
            'h': 'A4', 'u': 'A#4',
            'j': 'B4',
            'k': 'C5', 'o': 'C#5',
            'l': 'D5'
        };

        this.init();
    }

    init() {
        // UI elements
        this.startBtn = document.getElementById('startBtn');
        this.bellowsMeter = document.getElementById('bellowsMeter');
        this.angleDisplay = document.getElementById('angleDisplay');
        this.airFlowIndicator = document.getElementById('airFlow');
        this.hint = document.getElementById('hint');
        this.keys = document.querySelectorAll('.key');

        // Event listeners
        this.startBtn.addEventListener('click', () => this.start());

        // Keyboard events
        document.addEventListener('keydown', (e) => this.handleKeyDown(e));
        document.addEventListener('keyup', (e) => this.handleKeyUp(e));

        // Mouse/touch events for on-screen keyboard
        this.keys.forEach(key => {
            key.addEventListener('mousedown', () => this.playNote(key.dataset.note));
            key.addEventListener('mouseup', () => this.stopNote(key.dataset.note));
            key.addEventListener('mouseleave', () => this.stopNote(key.dataset.note));
            key.addEventListener('touchstart', (e) => {
                e.preventDefault();
                this.playNote(key.dataset.note);
            });
            key.addEventListener('touchend', () => this.stopNote(key.dataset.note));
        });
    }

    async start() {
        // Initialize audio context
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)();

        // Create master gain for bellows control
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = 0;
        this.masterGain.connect(this.audioContext.destination);

        // Bellows state for keyboard pumping
        this.bellowsPressed = false;
        this.bellowsDecayInterval = null;

        // Request device orientation permission (required on iOS)
        if (typeof DeviceOrientationEvent !== 'undefined' &&
            typeof DeviceOrientationEvent.requestPermission === 'function') {
            try {
                const permission = await DeviceOrientationEvent.requestPermission();
                if (permission !== 'granted') {
                    this.hint.textContent = 'Motion permission denied. Using keyboard bellows.';
                }
            } catch (e) {
                console.error('Error requesting motion permission:', e);
            }
        }

        // Start listening for device orientation (will work on mobile)
        window.addEventListener('deviceorientation', (e) => this.handleOrientation(e));
        window.addEventListener('devicemotion', (e) => this.handleMotion(e));

        this.isStarted = true;
        this.startBtn.textContent = 'Playing...';
        this.startBtn.disabled = true;
        this.hint.innerHTML = '<strong>SPACEBAR</strong> = pump bellows | <strong>A-L keys</strong> = play notes';

        // Start with some air so user can hear notes immediately
        this.setAirFlow(0.3);

        // Enable keyboard bellows by default (works everywhere)
        this.enableKeyboardBellows();
    }

    enableKeyboardBellows() {
        // Spacebar controls bellows - hold to pump air
        document.addEventListener('keydown', (e) => {
            if (e.code === 'Space' && !e.repeat && this.isStarted) {
                e.preventDefault();
                this.bellowsPressed = true;
                this.pumpBellows();
            }
            // Arrow up/down for gradual control
            if (e.code === 'ArrowUp' && this.isStarted) {
                e.preventDefault();
                this.setAirFlow(Math.min(1, this.airFlow + 0.1));
            }
            if (e.code === 'ArrowDown' && this.isStarted) {
                e.preventDefault();
                this.setAirFlow(Math.max(0, this.airFlow - 0.1));
            }
        });

        document.addEventListener('keyup', (e) => {
            if (e.code === 'Space') {
                this.bellowsPressed = false;
            }
        });

        // Start decay interval - air slowly leaks out
        this.bellowsDecayInterval = setInterval(() => {
            if (!this.bellowsPressed && this.airFlow > 0) {
                this.setAirFlow(this.airFlow - 0.02);
            }
        }, 50);
    }

    pumpBellows() {
        if (!this.bellowsPressed) return;

        // Pump air in while spacebar held
        this.setAirFlow(Math.min(1, this.airFlow + 0.05));

        // Continue pumping while held
        if (this.bellowsPressed) {
            requestAnimationFrame(() => this.pumpBellows());
        }
    }

    enableManualMode() {
        // Add manual slider for devices without motion sensors
        const sliderContainer = document.createElement('div');
        sliderContainer.className = 'manual-bellows';
        sliderContainer.innerHTML = `
            <label>Manual Bellows Control:</label>
            <input type="range" id="manualBellows" min="0" max="100" value="50">
        `;
        sliderContainer.style.cssText = `
            margin: 20px 0;
            padding: 15px;
            background: rgba(255,255,255,0.05);
            border-radius: 10px;
        `;

        const slider = sliderContainer.querySelector('input');
        slider.style.cssText = 'width: 200px; margin-left: 10px;';
        slider.addEventListener('input', (e) => {
            this.setAirFlow(e.target.value / 100);
        });

        this.startBtn.parentNode.insertBefore(sliderContainer, this.startBtn.nextSibling);

        // Set initial air flow
        this.setAirFlow(0.5);
    }

    handleOrientation(event) {
        // Beta is front-to-back tilt (-180 to 180)
        // We use the absolute value, normalized
        // Laptop screen typically at ~90-120 degrees when open
        // We'll use deviation from "neutral" position (~100 degrees)

        let beta = event.beta;
        if (beta === null) return;

        // Normalize beta: standing up = 90, tilted forward = lower
        // Map useful range (-30 to 90) to air flow (0 to 1)
        const neutralAngle = 45; // Neutral position
        const maxDeviation = 45; // Max tilt from neutral

        const deviation = Math.abs(beta - neutralAngle);
        const normalizedAir = Math.min(deviation / maxDeviation, 1);

        this.setAirFlow(normalizedAir);
        this.angleDisplay.textContent = `${Math.round(beta)}°`;
    }

    handleMotion(event) {
        // Fallback: use acceleration data
        if (!event.accelerationIncludingGravity) return;

        const { x, y, z } = event.accelerationIncludingGravity;
        if (y === null) return;

        // Use Y acceleration (forward/back tilt)
        const tilt = Math.abs(y) / 10; // Normalize roughly
        this.setAirFlow(Math.min(tilt, 1));
    }

    setAirFlow(value) {
        this.airFlow = Math.max(0, Math.min(1, value));

        // Update UI
        this.bellowsMeter.style.width = `${this.airFlow * 100}%`;

        // Update air flow indicator
        if (this.airFlow > 0.1) {
            this.airFlowIndicator.classList.add('active');
        } else {
            this.airFlowIndicator.classList.remove('active');
        }

        // Update master gain
        if (this.masterGain) {
            // Smooth transition
            this.masterGain.gain.setTargetAtTime(
                this.airFlow * 0.5, // Max volume 0.5
                this.audioContext.currentTime,
                0.1
            );
        }

        // Update key appearances
        this.keys.forEach(key => {
            if (this.airFlow < 0.1) {
                key.classList.add('no-air');
            } else {
                key.classList.remove('no-air');
            }
        });
    }

    handleKeyDown(event) {
        if (!this.isStarted) return;
        if (event.repeat) return; // Ignore key repeat

        const key = event.key.toLowerCase();
        const note = this.keyMap[key];

        if (note) {
            event.preventDefault();
            this.playNote(note);
            this.highlightKey(note, true);
        }
    }

    handleKeyUp(event) {
        if (!this.isStarted) return;

        const key = event.key.toLowerCase();
        const note = this.keyMap[key];

        if (note) {
            this.stopNote(note);
            this.highlightKey(note, false);
        }
    }

    highlightKey(note, active) {
        const keyElement = document.querySelector(`.key[data-note="${note}"]`);
        if (keyElement) {
            if (active) {
                keyElement.classList.add('active');
            } else {
                keyElement.classList.remove('active');
            }
        }
    }

    playNote(note) {
        if (!this.isStarted || !this.audioContext) return;
        if (this.activeNotes.has(note)) return; // Already playing

        const frequency = this.noteFrequencies[note];
        if (!frequency) return;

        // Create harmonium-like sound with multiple oscillators
        const noteGain = this.audioContext.createGain();
        noteGain.gain.value = 0;
        noteGain.connect(this.masterGain);

        const oscillators = [];

        // Fundamental frequency
        const osc1 = this.createOscillator(frequency, 'sawtooth', 0.4);
        osc1.connect(noteGain);
        oscillators.push(osc1);

        // Second harmonic
        const osc2 = this.createOscillator(frequency * 2, 'sine', 0.2);
        osc2.connect(noteGain);
        oscillators.push(osc2);

        // Third harmonic (reed-like quality)
        const osc3 = this.createOscillator(frequency * 3, 'triangle', 0.1);
        osc3.connect(noteGain);
        oscillators.push(osc3);

        // Slight detuned oscillator for warmth
        const osc4 = this.createOscillator(frequency * 1.002, 'sawtooth', 0.15);
        osc4.connect(noteGain);
        oscillators.push(osc4);

        // Start all oscillators
        oscillators.forEach(osc => osc.start());

        // Attack envelope (harmonium has a softer attack)
        noteGain.gain.setTargetAtTime(1, this.audioContext.currentTime, 0.05);

        // Store reference
        this.activeNotes.set(note, { oscillators, gainNode: noteGain });
    }

    createOscillator(frequency, type, detune = 0) {
        const osc = this.audioContext.createOscillator();
        osc.type = type;
        osc.frequency.value = frequency;

        // Add slight vibrato for realism
        const vibrato = this.audioContext.createOscillator();
        const vibratoGain = this.audioContext.createGain();
        vibrato.frequency.value = 5; // 5 Hz vibrato
        vibratoGain.gain.value = 2; // Subtle pitch variation
        vibrato.connect(vibratoGain);
        vibratoGain.connect(osc.frequency);
        vibrato.start();

        return osc;
    }

    stopNote(note) {
        const activeNote = this.activeNotes.get(note);
        if (!activeNote) return;

        const { oscillators, gainNode } = activeNote;

        // Release envelope
        gainNode.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.1);

        // Stop oscillators after release
        setTimeout(() => {
            oscillators.forEach(osc => {
                try {
                    osc.stop();
                } catch (e) {
                    // Already stopped
                }
            });
        }, 200);

        this.activeNotes.delete(note);
        this.highlightKey(note, false);
    }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.harmonium = new Harmonium();
});
