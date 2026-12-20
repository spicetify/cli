(function PlaybarButton() {
	if (!Spicetify.Platform.History || !Spicetify.Player || !Spicetify.Playbar) {
		setTimeout(PlaybarButton, 300);
		return;
	}

	const LYRICS_PATH = "/lyrics-plus";
	const FONT_KEY = "lyrics-plus:popup:font-size";
	const POS_KEY = "lyrics-plus:popup:geometry";
	const PIP_POS_KEY = "lyrics-plus:pip:geometry";
	const FONT_LIMIT = { min: 12, max: 32, step: 2 };

	const VIEW = { NONE: 0, FULL: 1, POPUP: 2, PIP: 3 };

	// Variable declarations (safe defaults at top)
	let popup = null;
	let pipWindow = null;
	let header = null;
	let body = null;
	let heading = null;
	let lines = [];
	let lineElements = [];
	let activeIndex = -1;
	let timer = null;
	let loadedUri = null;

	let isPopupMaximized = false;
	let preMaxGeo = null;
	let isPipMaximized = false;
	let prePipMaxGeo = null;
	let lastGoodPipGeo = null;
	let isPipMaxTransitioning = false;
	let isPipProgrammaticResize = false;
	let pipLastProgrammaticResizeAt = 0;
	let isClosingExplicitly = false;
	let isPipToggling = false;

	let fullButton, popupButton, pipButton;

	function getCurrentView() {
		if (pipWindow) return VIEW.PIP;
		if (popup && popup.style.display !== "none") return VIEW.POPUP;
		if (Spicetify.Platform.History.location.pathname === LYRICS_PATH) return VIEW.FULL;
		return VIEW.NONE;
	}

	function updateButtonStates() {
		const current = getCurrentView();
		if (fullButton) fullButton.active = current === VIEW.FULL;
		if (popupButton) popupButton.active = current === VIEW.POPUP;
		if (pipButton) pipButton.active = current === VIEW.PIP;
	}

	function persistPrePipMaxGeometry() {
		if (prePipMaxGeo && Number.isFinite(prePipMaxGeo.width) && prePipMaxGeo.width >= 280 && Number.isFinite(prePipMaxGeo.height) && prePipMaxGeo.height >= 200) {
			const g = { width: Math.round(prePipMaxGeo.width), height: Math.round(prePipMaxGeo.height) };
			if (Number.isFinite(prePipMaxGeo.x)) g.x = Math.round(prePipMaxGeo.x);
			if (Number.isFinite(prePipMaxGeo.y)) g.y = Math.round(prePipMaxGeo.y);
			try { localStorage.setItem(PIP_POS_KEY, JSON.stringify(g)); } catch (e) {}
			lastGoodPipGeo = g;
		}
	}

	function resetPipMaxState() {
		persistPrePipMaxGeometry();
		isPipMaximized = false;
		prePipMaxGeo = null;
		isPipMaxTransitioning = false;
		isPipProgrammaticResize = false;
		pipLastProgrammaticResizeAt = 0;
	}

	function isValidPopupGeo(geo) {
		return !!geo && Number.isFinite(geo.left) && Number.isFinite(geo.top) && Number.isFinite(geo.width) && Number.isFinite(geo.height) && geo.width >= 260 && geo.height >= 180;
	}

	function removePopupView(wasPip) {
		if (!popup) return;
		if (!wasPip && !isPopupMaximized) saveGeometry();
		clearInterval(timer);
		try { Spicetify.Player.removeEventListener("songchange", loadLyrics); } catch (e) {}
		popup.remove();
		popup = header = body = heading = null;
		lines = [];
		lineElements = [];
		activeIndex = -1;
		loadedUri = null;
		// Preserve maximized state and pre-max geometry across close/reopen.
	}

	function closePipWindow() {
		if (!pipWindow) return;
		const win = pipWindow;
		savePipGeometry(win);
		pipWindow = null;
		try { win.close(); } catch (e) {}
	}

	function closeAllViews(skipNavigation = false) {
		isClosingExplicitly = true;

		const wasPip = !!pipWindow;
		closePipWindow();
		removePopupView(wasPip);
		resetPipMaxState();

		if (!skipNavigation && Spicetify.Platform.History.location.pathname === LYRICS_PATH) {
			setTimeout(() => Spicetify.Platform.History.goBack(), 0);
		}

		isClosingExplicitly = false;
		updateButtonStates();
	}

	function handleFullPageToggle() {
		if (getCurrentView() === VIEW.FULL) closeAllViews();
		else {
			closeAllViews(true);
			Spicetify.Platform.History.push(LYRICS_PATH);
		}
	}

	function handlePopupToggle() {
		if (getCurrentView() === VIEW.POPUP) closeAllViews();
		else {
			closeAllViews();
			openPopup();
		}
	}

	async function handlePipToggle() {
		if (isPipToggling) return;
		if (getCurrentView() === VIEW.PIP) { closeAllViews(); return; }
		isPipToggling = true;
		try {
			closeAllViews(true);
			openPopup(true);
			await togglePip();
			if (!pipWindow) closeAllViews();
		} finally {
			isPipToggling = false;
		}
	}

	// Initialize playbar buttons
	fullButton = new Spicetify.Playbar.Button(
		"Lyrics Plus (Full page - A view)",
		`<svg role="img" height="16" width="16" aria-hidden="true" viewBox="0 0 16 16" data-encore-id="icon" fill="currentColor"><path d="M13.426 2.574a2.831 2.831 0 0 0-4.797 1.55l3.247 3.247a2.831 2.831 0 0 0 1.55-4.797zM10.5 8.118l-2.619-2.62A63303.13 63303.13 0 0 0 4.74 9.075L2.065 12.12a1.287 1.287 0 0 0 1.816 1.816l3.06-2.688 3.56-3.129zM7.12 4.094a4.331 4.331 0 1 1 4.786 4.786l-3.974 3.493-3.06 2.689a2.787 2.787 0 0 1-3.933-3.933l2.676-3.045 3.505-3.99z"></path></svg>`,
		handleFullPageToggle, false, false, false
	);

	popupButton = new Spicetify.Playbar.Button(
		"Lyrics Plus (Popup - B view)",
		`<svg role="img" height="16" width="16" viewBox="0 0 16 16" fill="currentColor"><path d="M14 2H2a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1zM2 3h12v2H2V3zm0 10V6h12v7H2z"/><path d="M4 8h5v1H4zm0 2h7v1H4z"/></svg>`,
		handlePopupToggle, false, false, false
	);

	pipButton = new Spicetify.Playbar.Button(
		"Lyrics Plus (Floating PiP - C view)",
		`<svg role="img" height="16" width="16" viewBox="0 0 16 16" fill="currentColor"><path d="M1.5 2.5A1.5 1.5 0 0 1 3 1h10a1.5 1.5 0 0 1 1.5 1.5v4a.75.75 0 0 1-1.5 0v-4a.5.5 0 0 0-.5-.5H3a.5.5 0 0 0-.5.5v11a.5.5 0 0 0 .5.5h4a.75.75 0 0 1 0 1.5H3A1.5 1.5 0 0 1 1.5 13.5v-11z"/><path d="M8.5 9.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5z"/></svg>`,
		handlePipToggle, false, false, false
	);

	const style = document.createElement("style");
	style.innerHTML = `
		[data-testid="lyrics-button"], button[aria-label="Lyrics"], button[aria-label="lyrics"] { display: none !important; }
		li[data-id="/lyrics-plus"] { display: none; }
		.lyrics-popup {
			position: fixed; z-index: 100; display: flex; flex-direction: column;
			min-width: 260px; min-height: 180px; max-width: calc(100vw - 16px); max-height: calc(100vh - 92px);
			border-radius: 12px; background: var(--spice-card); color: var(--spice-text);
			box-shadow: 0 16px 48px rgba(0, 0, 0, 0.6); overflow: hidden;
		}
		.lyrics-popup.maximized { border-radius: 0; }
		.lyrics-popup.maximized .lyrics-popup-resize { display: none !important; }
		.lyrics-popup-header { display: flex; align-items: center; gap: 4px; padding: 10px 12px 10px 16px; border-bottom: 1px solid rgba(var(--spice-rgb-text), 0.1); cursor: grab; user-select: none; }
		.lyrics-popup-header:active { cursor: grabbing; }
		.lyrics-popup-heading { flex: 1; min-width: 0; overflow: hidden; font-size: 14px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
		.lyrics-popup-header button { min-width: 28px; height: 28px; padding: 0 6px; border: 0; border-radius: 6px; background: transparent; color: var(--spice-subtext); font-size: 12px; font-weight: 700; cursor: pointer; }
		.lyrics-popup-header button:hover { background: rgba(var(--spice-rgb-text), 0.1); color: var(--spice-text); }
		.lyrics-popup-body { flex: 1; overflow-y: auto; padding: 16px; font-size: var(--lyrics-popup-font-size, 16px); font-weight: 700; line-height: 1.35; }
		.lyrics-popup-line { margin: 0 0 0.7em; color: var(--spice-subtext); opacity: 0.65; transition: color 0.2s, opacity 0.2s; }
		.lyrics-popup-line.synced { cursor: pointer; }
		.lyrics-popup-line.synced:hover, .lyrics-popup-line.active, .lyrics-popup-body.static .lyrics-popup-line { color: var(--spice-text); opacity: 1; }
		.lyrics-popup-message { margin-top: 30%; color: var(--spice-subtext); font-weight: 400; text-align: center; }
		.lyrics-popup-resize { position: absolute; z-index: 20; }
		.lyrics-popup-resize-t { top: 0; left: 0; width: 100%; height: 6px; cursor: ns-resize; }
		.lyrics-popup-resize-b { bottom: 0; left: 0; width: 100%; height: 8px; cursor: ns-resize; }
		.lyrics-popup-resize-l { top: 0; left: 0; width: 8px; height: 100%; cursor: ew-resize; }
		.lyrics-popup-resize-r { top: 0; right: 0; width: 8px; height: 100%; cursor: ew-resize; }
		.lyrics-popup-resize-tl { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; z-index: 22; }
		.lyrics-popup-resize-tr { top: 0; right: 0; width: 14px; height: 14px; cursor: nesw-resize; z-index: 22; }
		.lyrics-popup-resize-bl { bottom: 0; left: 0; width: 14px; height: 14px; cursor: nesw-resize; z-index: 22; }
		.lyrics-popup-resize-br { bottom: 0; right: 0; width: 22px; height: 22px; cursor: nwse-resize; display: flex; align-items: flex-end; justify-content: flex-end; padding: 4px; z-index: 22; user-select: none; }
	`;
	style.classList.add("lyrics-plus:visual:playbar-button");

	if (Spicetify.LocalStorage.get("lyrics-plus:visual:playbar-button") !== "false") setPlaybarButtons();
	window.addEventListener("lyrics-plus", (event) => {
		if (event.detail?.name === "playbar-button") event.detail.value ? setPlaybarButtons() : removePlaybarButtons();
	});

	Spicetify.Platform.History.listen((location) => {
		const onLyricsPage = location.pathname === LYRICS_PATH;
		if (onLyricsPage) {
			isClosingExplicitly = true;
			const wasPip = !!pipWindow;
			closePipWindow();
			removePopupView(wasPip);
			resetPipMaxState();
			isClosingExplicitly = false;
		}
		updateButtonStates();
	});

	function setPlaybarButtons() {
		document.head.appendChild(style);
		fullButton.register(); popupButton.register(); pipButton.register(); updateButtonStates();
	}

	function removePlaybarButtons() {
		closeAllViews(); style.remove();
		fullButton.deregister(); popupButton.deregister(); pipButton.deregister();
	}

	function headerButton(label, title, onClick) {
		const el = document.createElement("button"); el.type = "button"; el.textContent = label; el.title = title;
		el.addEventListener("click", onClick); return el;
	}

	function togglePopupMaximize() {
		if (!popup) return;
		if (isPopupMaximized) {
			isPopupMaximized = false;
			popup.classList.remove("maximized");
			const geo = isValidPopupGeo(preMaxGeo) ? preMaxGeo : loadGeometry();
			popup.style.left = `${Math.round(geo.left)}px`;
			popup.style.top = `${Math.round(geo.top)}px`;
			popup.style.width = `${Math.round(geo.width)}px`;
			popup.style.height = `${Math.round(geo.height)}px`;
			preMaxGeo = null;
		} else {
			const currentGeo = {
				left: parseFloat(popup.style.left),
				top: parseFloat(popup.style.top),
				width: parseFloat(popup.style.width),
				height: parseFloat(popup.style.height)
			};
			if (!isValidPopupGeo(currentGeo)) {
				const rect = popup.getBoundingClientRect();
				currentGeo.left = rect.left;
				currentGeo.top = rect.top;
				currentGeo.width = rect.width;
				currentGeo.height = rect.height;
			}
			preMaxGeo = currentGeo;
			isPopupMaximized = true;
			popup.classList.add("maximized");
			popup.style.left = "8px"; popup.style.top = "8px";
			popup.style.width = `calc(100vw - 16px)`; popup.style.height = `calc(100vh - 92px)`;
		}
		buildInternalHeader();
	}

	// PiP maximize helper (centered, 85% size)
	function togglePipFullscreen() {
		if (!pipWindow) return;
		if (isPipMaxTransitioning) return;
		isPipMaxTransitioning = true;
		try {
			if (isPipMaximized) {
				isPipMaximized = false;
				if (prePipMaxGeo) {
					const g = prePipMaxGeo;
					isPipProgrammaticResize = true;
					pipLastProgrammaticResizeAt = Date.now();
					try {
						if (Number.isFinite(g.width) && g.width >= 280) pipWindow.resizeTo(g.width, g.height);
						if (Number.isFinite(g.x) && Number.isFinite(g.y)) pipWindow.moveTo(g.x, g.y);
					} catch (e) {}
					// Persist restored geometry when valid
					try {
						if (Number.isFinite(g.width) && g.width >= 280 && Number.isFinite(g.height) && g.height >= 200) {
							const geo = { width: Math.round(g.width), height: Math.round(g.height) };
							if (Number.isFinite(g.x)) geo.x = Math.round(g.x);
							if (Number.isFinite(g.y)) geo.y = Math.round(g.y);
							localStorage.setItem(PIP_POS_KEY, JSON.stringify(geo));
							lastGoodPipGeo = geo;
						}
					} catch (e) {}
				}
				prePipMaxGeo = null;
				setTimeout(() => { isPipProgrammaticResize = false; }, 300);
			} else {
				// Avoid overwriting saved geometry on quick/double toggle
				if (!prePipMaxGeo) {
					const w = pipWindow.innerWidth || pipWindow.outerWidth || 440;
					const h = pipWindow.innerHeight || pipWindow.outerHeight || 520;
					const x = Number.isFinite(pipWindow.screenX) ? pipWindow.screenX : (Number.isFinite(pipWindow.screenLeft) ? pipWindow.screenLeft : 0);
					const y = Number.isFinite(pipWindow.screenY) ? pipWindow.screenY : (Number.isFinite(pipWindow.screenTop) ? pipWindow.screenTop : 0);
					prePipMaxGeo = { width: w, height: h, x, y };
				}
				isPipMaximized = true;
				try {
					const pipScreen = pipWindow?.screen || window.screen;
					const availW = Number.isFinite(pipScreen?.availWidth) ? pipScreen.availWidth : window.screen.availWidth;
					const availH = Number.isFinite(pipScreen?.availHeight) ? pipScreen.availHeight : window.screen.availHeight;
					const targetW = Math.floor(availW * 0.85);
					const targetH = Math.floor(availH * 0.85);
					isPipProgrammaticResize = true;
					pipLastProgrammaticResizeAt = Date.now();
					pipWindow.resizeTo(targetW, targetH);
					const actualW = pipWindow.innerWidth || targetW;
					const actualH = pipWindow.innerHeight || targetH;
					const centerX = Math.floor((availW - actualW) / 2);
					const centerY = Math.floor((availH - actualH) / 2);
					pipWindow.moveTo(centerX > 0 ? centerX : 0, centerY > 0 ? centerY : 0);
				} catch (e) {}
				setTimeout(() => { isPipProgrammaticResize = false; }, 300);
			}
			buildExternalHeader();
		} finally {
			isPipMaxTransitioning = false;
		}
	}

	function buildInternalHeader() {
		if (!header) return;
		header.replaceChildren();
		header.append(
			heading,
			headerButton("A−", "Smaller font size", () => stepFont(-1)),
			headerButton("A+", "Larger font size", () => stepFont(1)),
			headerButton(isPopupMaximized ? "⤡" : "⤢", isPopupMaximized ? "Restore original size" : "Maximize popup (fill Spotify area)", togglePopupMaximize),
			headerButton("🗎", "Go to built-in Spotify Lyrics page (A view)", handleFullPageToggle),
			headerButton("↗", "Move to external PiP window (C view)", handlePipToggle),
			headerButton("✕", "Close", () => closeAllViews())
		);
	}

	function buildExternalHeader() {
		if (!header) return;
		header.replaceChildren();
		header.append(
			heading,
			headerButton("A−", "Smaller font size", () => stepFont(-1)),
			headerButton("A+", "Larger font size", () => stepFont(1)),
			headerButton(isPipMaximized ? "⤡" : "⤢", isPipMaximized ? "Restore saved size and position (Document PiP)" : "Enlarge Document PiP window (85%) and center", togglePipFullscreen),
			headerButton("🗎", "Go to built-in Spotify Lyrics page (A view)", handleFullPageToggle),
			headerButton("↙", "Move back to popup window (B view)", handlePopupToggle),
			headerButton("✕", "Close", () => closeAllViews())
		);
	}

	function stepFont(dir) {
		const current = Number(localStorage.getItem(FONT_KEY)) || 16;
		const next = Math.max(FONT_LIMIT.min, Math.min(FONT_LIMIT.max, current + dir * FONT_LIMIT.step));
		try { localStorage.setItem(FONT_KEY, String(next)); } catch (e) {}
		popup?.style.setProperty("--lyrics-popup-font-size", `${next}px`);
		if (pipWindow?.document) {
			pipWindow.document.documentElement.style.setProperty("--lyrics-popup-font-size", `${next}px`);
			pipWindow.document.body.style.setProperty("--lyrics-popup-font-size", `${next}px`);
		}
	}

	function loadGeometry() {
		try {
			const saved = JSON.parse(localStorage.getItem(POS_KEY));
			if (saved && Number.isFinite(saved.top) && Number.isFinite(saved.left)) {
				const width = Number.isFinite(saved.width) ? saved.width : 380;
				const height = Number.isFinite(saved.height) ? saved.height : 420;
				const maxLeft = Math.max(0, window.innerWidth - width);
				const maxTop = Math.max(0, window.innerHeight - 92 - height);
				return { left: Math.min(Math.max(8, saved.left), maxLeft), top: Math.min(Math.max(8, saved.top), maxTop), width: Math.min(window.innerWidth - 16, Math.max(260, width)), height: Math.min(window.innerHeight - 92, Math.max(180, height)) };
			}
		} catch (e) {}
		return { left: Math.max(10, window.innerWidth - 410), top: Math.max(10, window.innerHeight - 560), width: 380, height: Math.min(480, window.innerHeight - 200) };
	}

	function saveGeometry() {
		if (!popup || pipWindow || isPopupMaximized) return;
		const rect = popup.getBoundingClientRect();
		try { localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) })); } catch (e) {}
	}

	function loadPipGeometry() {
		try {
			const saved = JSON.parse(localStorage.getItem(PIP_POS_KEY));
			if (saved && typeof saved.width === "number" && typeof saved.height === "number"
				&& Number.isFinite(saved.width) && Number.isFinite(saved.height)
				&& saved.width >= 280 && saved.height >= 200) {
				const geo = { width: Math.max(280, Math.round(saved.width)), height: Math.max(200, Math.round(saved.height)) };
				if (typeof saved.x === "number" && Number.isFinite(saved.x)) geo.x = Math.round(saved.x);
				if (typeof saved.y === "number" && Number.isFinite(saved.y)) geo.y = Math.round(saved.y);
				lastGoodPipGeo = geo;
				return geo;
			}
		} catch (e) {}
		if (lastGoodPipGeo && Number.isFinite(lastGoodPipGeo.width) && lastGoodPipGeo.width >= 280
			&& Number.isFinite(lastGoodPipGeo.height) && lastGoodPipGeo.height >= 200) {
			return { ...lastGoodPipGeo };
		}
		return { width: 440, height: 520 };
	}

	function savePipGeometry(win) {
		const w = win || pipWindow;
		if (!w) return;
		// While maximized, preserve the pre-max geometry
		if (isPipMaximized && prePipMaxGeo) {
			const g = prePipMaxGeo;
			if (Number.isFinite(g.width) && g.width >= 280 && Number.isFinite(g.height) && g.height >= 200) {
				try {
					const geo = { width: Math.round(g.width), height: Math.round(g.height) };
					if (Number.isFinite(g.x)) geo.x = Math.round(g.x);
					if (Number.isFinite(g.y)) geo.y = Math.round(g.y);
					if (!Number.isFinite(geo.x) && lastGoodPipGeo && Number.isFinite(lastGoodPipGeo.x)) geo.x = Math.round(lastGoodPipGeo.x);
					if (!Number.isFinite(geo.y) && lastGoodPipGeo && Number.isFinite(lastGoodPipGeo.y)) geo.y = Math.round(lastGoodPipGeo.y);
					localStorage.setItem(PIP_POS_KEY, JSON.stringify(geo));
					lastGoodPipGeo = geo;
				} catch (e) {}
			}
			return;
		}
		if (isPipMaximized) return;
		if (isPipMaxTransitioning) return;
		if (isPipProgrammaticResize) return;
		if (pipLastProgrammaticResizeAt && (Date.now() - pipLastProgrammaticResizeAt < 250)) return;
		try {
			let width = w.innerWidth;
			let height = w.innerHeight;
			if (!Number.isFinite(width) || width <= 0) width = w.outerWidth;
			if (!Number.isFinite(height) || height <= 0) height = w.outerHeight;
			let x = w.screenX;
			let y = w.screenY;
			if (!Number.isFinite(x) && Number.isFinite(w.screenLeft)) x = w.screenLeft;
			if (!Number.isFinite(y) && Number.isFinite(w.screenTop)) y = w.screenTop;
			// Reject invalid / zero-size / NaN / too-small values
			if (!Number.isFinite(width) || width < 280) return;
			if (!Number.isFinite(height) || height < 200) return;
			if (width <= 0 || height <= 0) return;
			// Fall back to last known good x/y when invalid
			if (!Number.isFinite(x) && lastGoodPipGeo && Number.isFinite(lastGoodPipGeo.x)) x = lastGoodPipGeo.x;
			if (!Number.isFinite(y) && lastGoodPipGeo && Number.isFinite(lastGoodPipGeo.y)) y = lastGoodPipGeo.y;
			const geo = { width: Math.round(width), height: Math.round(height) };
			if (Number.isFinite(x)) geo.x = Math.round(x);
			if (Number.isFinite(y)) geo.y = Math.round(y);
			localStorage.setItem(PIP_POS_KEY, JSON.stringify(geo));
			lastGoodPipGeo = geo;
		} catch (e) {}
	}

	function initDraggable(targetPopup, handle) {
		if (handle.dataset.lyricsDragBound === "1") return;
		handle.dataset.lyricsDragBound = "1";
		let isDragging = false;
		let startX = 0, startY = 0, origLeft = 0, origTop = 0;

		handle.addEventListener("mousedown", (e) => {
			if (e.target.tagName === "BUTTON" || pipWindow || isPopupMaximized) return;
			isDragging = true;
			startX = e.clientX; startY = e.clientY;
			const rect = targetPopup.getBoundingClientRect();
			origLeft = rect.left; origTop = rect.top;

			const onMouseMove = (moveEvent) => {
				if (!isDragging) return;
				const maxLeft = window.innerWidth - targetPopup.offsetWidth;
				const maxTop = window.innerHeight - 90 - targetPopup.offsetHeight;
				targetPopup.style.left = `${Math.min(Math.max(0, origLeft + (moveEvent.clientX - startX)), maxLeft)}px`;
				targetPopup.style.top = `${Math.min(Math.max(0, origTop + (moveEvent.clientY - startY)), maxTop)}px`;
			};

			const onMouseUp = () => {
				if (isDragging) { isDragging = false; saveGeometry(); }
				window.removeEventListener("mousemove", onMouseMove);
				window.removeEventListener("mouseup", onMouseUp);
			};

			window.addEventListener("mousemove", onMouseMove);
			window.addEventListener("mouseup", onMouseUp);
		});
	}

	function initPipDraggable(win, handleEl) {
		if (handleEl.dataset.lyricsPipDragBound === "1") return;
		handleEl.dataset.lyricsPipDragBound = "1";
		let isDragging = false;
		let startScreenX = 0, startScreenY = 0, winStartX = 0, winStartY = 0;

		handleEl.addEventListener("mousedown", (e) => {
			if (e.target.tagName === "BUTTON" || isPipMaximized) return;
			isDragging = true;
			startScreenX = e.screenX; startScreenY = e.screenY;
			winStartX = win.screenX; winStartY = win.screenY;

			const onMouseMove = (moveEvent) => {
				if (!isDragging) return;
				try { win.moveTo(winStartX + (moveEvent.screenX - startScreenX), winStartY + (moveEvent.screenY - startScreenY)); } catch (err) {}
			};

			const onMouseUp = () => {
				if (isDragging) { isDragging = false; savePipGeometry(win); }
				win.removeEventListener("mousemove", onMouseMove);
				win.removeEventListener("mouseup", onMouseUp);
			};

			win.addEventListener("mousemove", onMouseMove);
			win.addEventListener("mouseup", onMouseUp);
		});
	}

	function initResizable(targetPopup, handles) {
		const attach = (handle, type) => {
			if (!handle) return;
			handle.addEventListener("mousedown", (e) => {
				if (isPopupMaximized) return;
				e.preventDefault(); e.stopPropagation();

				const startX = e.clientX, startY = e.clientY;
				const rect = targetPopup.getBoundingClientRect();
				const origLeft = rect.left, origTop = rect.top, origW = rect.width, origH = rect.height;
				const minW = 260, minH = 180;

				const onMouseMove = (moveEvent) => {
					const deltaX = moveEvent.clientX - startX, deltaY = moveEvent.clientY - startY;
					if (type.includes("r")) { targetPopup.style.width = `${Math.max(minW, Math.min(window.innerWidth - origLeft - 8, origW + deltaX))}px`; }
					if (type.includes("l")) {
						let newW = origW - deltaX, newLeft = origLeft + deltaX;
						if (newW < minW) { newLeft = origLeft + (origW - minW); newW = minW; } 
						else if (newLeft < 8) { newW = origLeft + origW - 8; newLeft = 8; }
						targetPopup.style.width = `${newW}px`; targetPopup.style.left = `${newLeft}px`;
					}
					if (type.includes("b")) { targetPopup.style.height = `${Math.max(minH, Math.min(window.innerHeight - origTop - 92, origH + deltaY))}px`; }
					if (type.includes("t")) {
						let newH = origH - deltaY, newTop = origTop + deltaY;
						if (newH < minH) { newTop = origTop + (origH - minH); newH = minH; } 
						else if (newTop < 8) { newH = origTop + origH - 8; newTop = 8; }
						targetPopup.style.height = `${newH}px`; targetPopup.style.top = `${newTop}px`;
					}
				};

				const onMouseUp = () => { saveGeometry(); window.removeEventListener("mousemove", onMouseMove); window.removeEventListener("mouseup", onMouseUp); };
				window.addEventListener("mousemove", onMouseMove); window.addEventListener("mouseup", onMouseUp);
			});
		};
		for (const [key, el] of Object.entries(handles)) attach(el, key);
	}

	async function togglePip() {
		if (pipWindow) { dockFromPip(); return; }
		if (!("documentPictureInPicture" in window)) { Spicetify.showNotification("Document Picture-in-Picture is not supported."); closeAllViews(); return; }

		try {
			const pipGeo = loadPipGeometry();
			// Wait for the browser to create the native window
			const tempWin = await window.documentPictureInPicture.requestWindow({ width: pipGeo.width, height: pipGeo.height });

			// Race-condition guard: if variables were cleared while waiting,
			// close the newly opened window and exit.
			if (!header || !popup || isClosingExplicitly) {
				tempWin.close();
				return;
			}

			// Safe to assign the final window reference
			pipWindow = tempWin;

			// Restore saved position when valid
			try {
				if (typeof pipGeo.x === "number" && Number.isFinite(pipGeo.x) &&
					typeof pipGeo.y === "number" && Number.isFinite(pipGeo.y)) {
					const pipScreen = pipWindow?.screen || window.screen;
					const availW = Number.isFinite(pipScreen?.availWidth) ? pipScreen.availWidth : window.screen.availWidth;
					const availH = Number.isFinite(pipScreen?.availHeight) ? pipScreen.availHeight : window.screen.availHeight;
					const maxX = Math.max(0, availW - (pipGeo.width || 440));
					const maxY = Math.max(0, availH - (pipGeo.height || 520));
					const x = Math.min(Math.max(0, pipGeo.x), maxX);
					const y = Math.min(Math.max(0, pipGeo.y), maxY);
					pipWindow.moveTo(x, y);
					setTimeout(() => { try { pipWindow.moveTo(x, y); } catch (e) {} }, 0);
				}
			} catch (e) {}

			const rootStyle = getComputedStyle(document.documentElement);
			const bodyStyle = getComputedStyle(document.body);
			const fontSize = Number(localStorage.getItem(FONT_KEY)) || 16;

			const pipStyle = pipWindow.document.createElement("style");
			pipStyle.textContent = `
				:root { --spice-card: ${rootStyle.getPropertyValue("--spice-card") || "#181818"}; --spice-text: ${rootStyle.getPropertyValue("--spice-text") || "#ffffff"}; --spice-subtext: ${rootStyle.getPropertyValue("--spice-subtext") || "#b3b3b3"}; --spice-rgb-text: ${rootStyle.getPropertyValue("--spice-rgb-text") || "255, 255, 255"}; --lyrics-popup-font-size: ${fontSize}px; }
				html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: var(--spice-card); color: var(--spice-text); font-family: ${bodyStyle.fontFamily || "sans-serif"}; display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box; }
				${style.innerHTML}
				.lyrics-popup { position: static !important; width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; border-radius: 0 !important; box-shadow: none !important; }
				.lyrics-popup-resize { display: none !important; }
				.lyrics-popup-header { -webkit-app-region: drag; cursor: grab !important; user-select: none; }
				.lyrics-popup-header:active { cursor: grabbing !important; }
				.lyrics-popup-header button { -webkit-app-region: no-drag; cursor: pointer; }
			`;
			pipWindow.document.head.appendChild(pipStyle);

			buildExternalHeader();
			pipWindow.document.body.append(header, body);
			popup.style.display = "none";

			updateButtonStates();
			initPipDraggable(pipWindow, header);

			if (header.dataset.lyricsPipDblclickBound !== "1") {
				header.addEventListener("dblclick", (e) => { if (e.target.tagName !== "BUTTON") togglePipFullscreen(); });
				header.dataset.lyricsPipDblclickBound = "1";
			}
			
			pipWindow.addEventListener("resize", () => {
				if (isPipMaximized) return;
				if (isPipMaxTransitioning) return;
				if (isPipProgrammaticResize) {
					setTimeout(() => { isPipProgrammaticResize = false; }, 0);
					return;
				}
				if (pipLastProgrammaticResizeAt && (Date.now() - pipLastProgrammaticResizeAt < 250)) return;
				savePipGeometry();
			});
			
			const pipWinRef = pipWindow;
			pipWinRef.addEventListener("pagehide", () => {
				savePipGeometry(pipWinRef);
				if (!isClosingExplicitly) {
					dockFromPip();
				}
			});
		} catch (err) {
			if (pipWindow) { const win = pipWindow; pipWindow = null; try { win.close(); } catch (e) {} }
			console.error("[Lyrics Plus] PiP startup error:", err);
			Spicetify.showNotification("Could not open floating window: " + err.message);
		}
	}

	function dockFromPip() {
		if (pipWindow) savePipGeometry(pipWindow);
		if (!pipWindow && (!popup || popup.style.display !== "none")) return;

		resetPipMaxState();

		if (isPopupMaximized && !isValidPopupGeo(preMaxGeo)) {
			isPopupMaximized = false;
			preMaxGeo = null;
			if (popup) popup.classList.remove("maximized");
		}

		buildInternalHeader();

		if (popup && header && body) {
			popup.prepend(header, body);
			popup.style.display = "flex";
		}

		if (pipWindow) { const win = pipWindow; pipWindow = null; try { win.close(); } catch(e){} }
		updateButtonStates();
	}

	function openPopup(forPip = false) {
		const geo = loadGeometry();
		popup = document.createElement("div");
		popup.className = "lyrics-popup";
		popup.style.setProperty("--lyrics-popup-font-size", `${Number(localStorage.getItem(FONT_KEY)) || 16}px`);
		
		if (isPopupMaximized && !isValidPopupGeo(preMaxGeo)) {
			isPopupMaximized = false;
			preMaxGeo = null;
		}

		if (isPopupMaximized) {
			popup.classList.add("maximized");
			popup.style.left = "8px"; popup.style.top = "8px";
			popup.style.width = `calc(100vw - 16px)`; popup.style.height = `calc(100vh - 92px)`;
		} else {
			popup.style.left = `${geo.left}px`; popup.style.top = `${geo.top}px`;
			popup.style.width = `${geo.width}px`; popup.style.height = `${geo.height}px`;
		}

		if (forPip) popup.style.display = "none";

		if (!header) {
			header = document.createElement("div"); header.className = "lyrics-popup-header";
			heading = document.createElement("div"); heading.className = "lyrics-popup-heading";
		}
		
		if (!forPip) buildInternalHeader();

		if (header.dataset.lyricsPopupDblclickBound !== "1") {
			header.addEventListener("dblclick", (e) => { if (e.target.tagName !== "BUTTON" && !pipWindow) togglePopupMaximize(); });
			header.dataset.lyricsPopupDblclickBound = "1";
		}
		initDraggable(popup, header);

		body = document.createElement("div");
		body.className = "lyrics-popup-body";

		const createHandle = (cls) => { const el = document.createElement("div"); el.className = `lyrics-popup-resize lyrics-popup-resize-${cls}`; return el; };
		const handles = { t: createHandle("t"), b: createHandle("b"), l: createHandle("l"), r: createHandle("r"), tl: createHandle("tl"), tr: createHandle("tr"), bl: createHandle("bl"), br: createHandle("br") };
		handles.br.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" opacity="0.35"><circle cx="8" cy="2" r="1.2"/><circle cx="8" cy="5.5" r="1.2"/><circle cx="4.5" cy="5.5" r="1.2"/><circle cx="8" cy="9" r="1.2"/><circle cx="4.5" cy="9" r="1.2"/><circle cx="1" cy="9" r="1.2"/></svg>`;

		popup.append(header, body, ...Object.values(handles));
		initResizable(popup, handles);
		document.body.appendChild(popup);

		updateButtonStates();
		Spicetify.Player.addEventListener("songchange", loadLyrics);
		timer = setInterval(syncActiveLine, 250);
		loadLyrics();
	}

	function showMessage(text) {
		lines = []; lineElements = []; activeIndex = -1;
		body.classList.remove("static"); body.replaceChildren();
		const message = document.createElement("div");
		message.className = "lyrics-popup-message";
		message.textContent = text;
		body.appendChild(message);
	}

	async function fetchFromSpotify(uri) {
		const id = uri.split(":")[2];
		const response = await Spicetify.CosmosAsync.get(`https://spclient.wg.spotify.com/color-lyrics/v2/track/${id}?format=json&vocalRemoval=false&market=from_token`);
		const lyrics = response?.lyrics;
		if (!lyrics?.lines?.length) return null;
		const synced = lyrics.syncType === "LINE_SYNCED";
		return lyrics.lines.map((line) => ({ text: line.words, startTime: synced ? Number(line.startTimeMs) : null }));
	}

	async function fetchFromLrclib(meta) {
		const query = new URLSearchParams({ track_name: meta.title, artist_name: meta.artist_name, album_name: meta.album_title, duration: String(Number(meta.duration) / 1000) });
		const response = await fetch(`https://lrclib.net/api/get?${query}`);
		if (!response.ok) return null;
		const data = await response.json();
		if (data.instrumental) return [{ text: "♪ Instrumental ♪", startTime: null }];
		if (data.syncedLyrics) {
			const parsed = [];
			for (const raw of data.syncedLyrics.split("\n")) {
				const match = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/);
				if (match) parsed.push({ text: match[3], startTime: (Number(match[1]) * 60 + Number(match[2])) * 1000 });
			}
			if (parsed.length) return parsed;
		}
		if (data.plainLyrics) return data.plainLyrics.split("\n").map((text) => ({ text, startTime: null }));
		return null;
	}

	async function loadLyrics() {
		if (!popup && !pipWindow) return;
		const item = Spicetify.Player.data?.item;
		const meta = item?.metadata;
		if (!item?.uri || !meta) { heading.textContent = "Lyrics"; showMessage("Nothing is playing"); return; }
		if (item.uri === loadedUri) return;
		loadedUri = item.uri;
		heading.textContent = `${meta.title} · ${meta.artist_name}`;
		showMessage("Loading lyrics…");

		let result = null;
		for (const source of [() => fetchFromSpotify(item.uri), () => fetchFromLrclib(meta)]) {
			try { result = await source(); } catch (error) {}
			if (result) break;
		}
		if ((!popup && !pipWindow) || loadedUri !== item.uri) return;
		if (!result) { showMessage("No lyrics found for this song"); return; }

		lines = result; activeIndex = -1;
		const isSynced = lines.some((line) => line.startTime !== null);
		body.classList.toggle("static", !isSynced);
		body.replaceChildren();
		lineElements = lines.map((line) => {
			const el = document.createElement("p"); el.className = "lyrics-popup-line"; el.textContent = line.text || "♪";
			if (line.startTime !== null) {
				el.classList.add("synced"); el.addEventListener("click", () => Spicetify.Player.seek(line.startTime));
			}
			body.appendChild(el); return el;
		});
		body.scrollTop = 0; syncActiveLine();
	}

	function syncActiveLine() {
		if ((!popup && !pipWindow) || !lines.length || lines[0].startTime === null) return;
		const progress = Spicetify.Player.getProgress();
		let index = -1;
		for (let i = 0; i < lines.length; i++) { if (lines[i].startTime <= progress) index = i; else break; }
		if (index === activeIndex) return;
		lineElements[activeIndex]?.classList.remove("active");
		activeIndex = index;
		const el = lineElements[index];
		if (!el) return;
		el.classList.add("active");
		if (!body.matches(":hover")) {
			body.scrollTo({ top: el.offsetTop - body.offsetTop - body.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
		}
	}
})();