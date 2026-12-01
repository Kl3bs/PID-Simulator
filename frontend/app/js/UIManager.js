/*
    MÓDULO DE INTERFACE DO USUÁRIO (UI)
    Responsável por todos os inputs (botões, sliders, presets, HUD 3D) e outputs (telemetria, métricas, histórico).
*/

// Detecta se está rodando localmente ou em produção
const isLocalEnv =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1" ||
  window.location.hostname === "0.0.0.0" ||
  window.location.hostname === "" ||
  window.location.hostname.endsWith(".local") ||
  window.location.hostname.startsWith("192.168.") ||
  window.location.hostname.startsWith("10.") ||
  window.location.hostname.startsWith("172.");

const API_BASE_URL = isLocalEnv
  ? `http://${window.location.hostname === "0.0.0.0" || !window.location.hostname ? "localhost" : window.location.hostname}:8081`
  : "https://sketch-1-backend.onrender.com";

window.UIManager = {
  presets: {
    p: {
      kp: 28.0,
      ki: 0.0,
      kd: 0.0,
      code: `// Ensaio 1: Controle Proporcional Puro (P)
// Rápida partida, mas oscila (Overshoot) e deixa erro residual em rampas
let kp = 28.0;

let forca = kp * error;

// Saturação física do atuador [-1500N, 1500N]
forca = Math.max(-1500, Math.min(1500, forca));
return forca;`,
    },
    pd: {
      kp: 28.0,
      ki: 0.0,
      kd: 85.0,
      code: `// Ensaio 2: Controle Proporcional-Derivativo (PD)
// O termo Kd amortece a chegada eliminando o Overshoot em pista plana
let kp = 28.0;
let kd = 85.0;

let forca = (kp * error) + (kd * derivative);

forca = Math.max(-1500, Math.min(1500, forca));
return forca;`,
    },
    pi: {
      kp: 22.0,
      ki: 1.2,
      kd: 0.0,
      code: `// Ensaio 3: Controle Proporcional-Integral (PI)
// Anula o erro estacionário em aclives, porém com baixo amortecimento
let kp = 22.0;
let ki = 1.2;

let forca = (kp * error) + (ki * integral);

forca = Math.max(-1500, Math.min(1500, forca));
return forca;`,
    },
    pid: {
      kp: 28.0,
      ki: 1.2,
      kd: 85.0,
      code: `// Controle de Posição do Veículo na Pista 3D (TCC Benchmark Ótimo)
let kp = 28.0;
let ki = 1.2;
let kd = 85.0;

// Força PID + Feedforward da perturbação de relevo (-disturbance)
// Dica: Alterne o botão 'Anti-Windup' na barra para ver o efeito do Clamping
let forca = (kp * error) + 
            (ki * integral) + 
            (kd * derivative) - disturbance;

// Limite do atuador do motor [-1500N, 1500N]
forca = Math.max(-1500, Math.min(1500, forca));

return forca;`,
    },
  },

  init: function () {
    // Restaura tema preferido se salvo
    if (localStorage.getItem("pid_ui_theme") === "light") {
      document.body.classList.add("light-theme");
    }

    // Botão Tema Claro / Escuro
    const themeBtn = document.getElementById("btn-theme-toggle");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        const isLight = document.body.classList.toggle("light-theme");
        localStorage.setItem("pid_ui_theme", isLight ? "light" : "dark");
      });
    }

    // Botão reabrir Tutorial na Topbar
    const openTutBtn = document.getElementById("btn-open-tutorial");
    if (openTutBtn) {
      openTutBtn.addEventListener("click", () => {
        this.showOnboarding();
      });
    }

    // Seções colapsáveis no painel direito
    document.querySelectorAll(".detail-section-header").forEach((hdr) => {
      hdr.addEventListener("click", () => {
        const sec = hdr.closest(".detail-section");
        if (sec) sec.classList.toggle("collapsed");
      });
    });

    // Slider de alvo (Setpoint)
    const slider = document.getElementById("target-slider");
    const display = document.getElementById("target-value");
    if (slider) {
      const updateSliderFill = () => {
        const min = parseFloat(slider.min) || 100;
        const max = parseFloat(slider.max) || 900;
        const val = parseFloat(slider.value) || 600;
        const pct = ((val - min) / (max - min)) * 100;
        slider.style.background = `linear-gradient(90deg, var(--accent) ${pct}%, var(--bg-surface) ${pct}%)`;
      };
      updateSliderFill();

      slider.addEventListener("input", (e) => {
        const val = parseFloat(e.target.value);
        if (display) display.innerText = val.toFixed(0);
        if (window.SIM_STATE) window.SIM_STATE.setPoint = val;
        updateSliderFill();

        const activeScene = window.ActiveScene;
        if (activeScene && activeScene.updateTargetLine) {
          activeScene.updateTargetLine(val);
        } else if (window.Scene3D) {
          window.Scene3D.updateTargetLine(val);
        }

        if (window.SIM_STATE && !window.SIM_STATE.isRunning) {
          this.updateTelemetry(
            window.SIM_STATE.position || 0,
            window.SIM_STATE.velocity || 0,
            val - (window.SIM_STATE.position || 0),
            0
          );
        }
      });
    }

    // Troca de abas e sincronização com icon-rail
    const selectTab = (tabName) => {
      if (!tabName) return;
      document
        .querySelectorAll(".tab-btn")
        .forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
      document
        .querySelectorAll(".icon-rail-btn[data-tab]")
        .forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
      document
        .querySelectorAll(".tab-content")
        .forEach((c) => c.classList.remove("active"));
      const targetEl = document.getElementById(tabName);
      if (targetEl) targetEl.classList.add("active");
      if (
        tabName === "chart" &&
        window.ChartAnalytics &&
        window.ChartAnalytics.chart
      ) {
        setTimeout(() => window.ChartAnalytics.chart.resize(), 60);
      }
    };

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => selectTab(btn.dataset.tab));
    });

    document.querySelectorAll(".icon-rail-btn[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => selectTab(btn.dataset.tab));
    });

    // Presets Didáticos de Código PID
    document.querySelectorAll(".preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const key = chip.dataset.preset;
        const preset = this.presets[key];
        if (!preset) return;

        document.querySelectorAll(".preset-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");

        if (window.CodeEditor && window.CodeEditor.setValue) {
          window.CodeEditor.setValue(preset.code);
        }
        if (window.SIM_STATE) {
          window.SIM_STATE.kp = preset.kp;
          window.SIM_STATE.ki = preset.ki;
          window.SIM_STATE.kd = preset.kd;
        }
        this.hideError();
      });
    });

    // Botão Restaurar Código Padrão
    const restoreBtn = document.getElementById("btn-restore-code");
    if (restoreBtn) {
      restoreBtn.addEventListener("click", () => {
        const pidChip = document.querySelector('.preset-chip[data-preset="pid"]');
        if (pidChip) pidChip.click();
      });
    }

    // Botão Simular / Pausa
    document.getElementById("play-btn")?.addEventListener("click", () => {
      if (!window.SIM_STATE.isRunning) {
        window.SIM_STATE.isRunning = true;
        window.SIM_STATE.lastTime = 0;
        window.SIM_STATE.lastError =
          window.SIM_STATE.setPoint - window.SIM_STATE.position;
        this.setPlayButtonState(true);
        if (window.PhysicsEngine) {
          window.PhysicsEngine.animationId = requestAnimationFrame(window.PhysicsEngine.loop);
        }
      } else {
        window.SIM_STATE.isRunning = false;
        this.setPlayButtonState(false);
        cancelAnimationFrame(window.PhysicsEngine?.animationId);
      }
    });

    // Botão Reset
    document.getElementById("reset-btn")?.addEventListener("click", () => {
      window.SIM_STATE.isRunning = false;
      cancelAnimationFrame(window.PhysicsEngine?.animationId);
      this.setPlayButtonState(false);

      window.PhysicsEngine?.reset();

      const activeScene = window.ActiveScene;
      if (activeScene && activeScene.reset) {
        activeScene.reset();
      } else if (window.Scene3D) {
        Scene3D.reset();
      }

      if (window.ChartAnalytics) ChartAnalytics.reset();
      this.updateTelemetry(0, 0, window.SIM_STATE.setPoint, 0);
      this.hideError();

      document.getElementById("rise-time").textContent = "--";
      document.getElementById("overshoot").textContent = "--";
      document.getElementById("final-error").textContent = "--";
      document.getElementById("settling-time").textContent = "Pendente...";
      if (document.getElementById("metric-iae")) document.getElementById("metric-iae").textContent = "--";
      if (document.getElementById("metric-ise")) document.getElementById("metric-ise").textContent = "--";
      if (document.getElementById("metric-itae")) document.getElementById("metric-itae").textContent = "--";
      this.updateDisturbance(0);
    });

    // Inicializa CodeMirror
    try {
      if (window.CodeEditor) {
        window.CodeEditor.init("custom-code");
      }
    } catch (e) {
      console.error("Erro ao inicializar CodeMirror:", e);
    }

    // Exportar CSV do Histórico
    const exportBtn = document.getElementById("export-csv-btn");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        const selectedRadio = document.querySelector(
          'input[name="export_run_id"]:checked'
        );
        if (selectedRadio) {
          this.downloadRunCSV(selectedRadio.value);
          selectedRadio.checked = false;
          return;
        }

        const history = window.SIM_STATE.runHistory || [];
        if (history.length === 0) {
          alert("Nenhuma simulação no histórico para exportar.");
          return;
        }

        const headers = [
          "Run ID", "Estudante", "Fase", "Tempo de Subida (s)", "Sobressinal (%)",
          "Tempo Acomodacao (s)", "Erro Final (m)", "Pontuacao", "Data"
        ];
        const rows = history.map((r) => [
          r.id,
          `"${r.username || "Anônimo"}"`,
          `"${r.level || "Fase 1"}"`,
          r.riseTime !== null && r.riseTime !== undefined ? Number(r.riseTime).toFixed(2) : "",
          r.overshoot !== undefined && r.overshoot !== null ? Number(r.overshoot).toFixed(2) : "",
          r.settlingTime !== null && r.settlingTime !== undefined ? Number(r.settlingTime).toFixed(2) : "",
          r.finalError !== undefined && r.finalError !== null ? Math.abs(Number(r.finalError)).toFixed(2) : "",
          r.score !== undefined && r.score !== null ? Number(r.score).toFixed(1) : "",
          r.date ? new Date(r.date).toLocaleString("pt-BR") : ""
        ].join(","));

        const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows].join("\n");
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `historico_simulacoes_pid_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        link.remove();
      });
    }

    // Limpar Histórico
    const clearHistoryBtn = document.getElementById("clear-history-btn");
    if (clearHistoryBtn) {
      clearHistoryBtn.addEventListener("click", () => {
        this.clearHistory();
      });
    }

    // Modal Resultado - Fechar
    const btnCloseModal = document.getElementById("modal-btn-close");
    if (btnCloseModal) {
      btnCloseModal.addEventListener("click", () => {
        this.hideResultModal();
      });
    }

    const resultModal = document.getElementById("result-modal");
    if (resultModal) {
      resultModal.addEventListener("click", (e) => {
        if (e.target === resultModal) {
          this.hideResultModal();
        }
      });
    }

    // Modal Resultado - Emitir PDF via Backend
    const btnSaveReport = document.getElementById("modal-btn-save-report");
    const btnSaveOnly = document.getElementById("modal-btn-save-only");
    const usernameInput = document.getElementById("modal-username");

    if (btnSaveReport) {
      btnSaveReport.addEventListener("click", () => {
        let username = usernameInput ? usernameInput.value.trim() : "";
        if (!username) username = "Anônimo";

        this.hideResultModal();
        if (this._modalPendingPayload) {
          this._modalPendingPayload.username = username;
          this.submitRunToBackend(this._modalPendingPayload);
        }
      });
    }

    // Modal Resultado - Salvar apenas localmente sem requisitar PDF
    if (btnSaveOnly) {
      btnSaveOnly.addEventListener("click", () => {
        let username = usernameInput ? usernameInput.value.trim() : "";
        if (!username) username = "Anônimo";

        this.hideResultModal();
        if (this._modalPendingPayload) {
          this._modalPendingPayload.username = username;
          const score = this._calculateScore(this._modalPendingPayload);
          this.saveRunToStorage(this._modalPendingPayload, score);
        }
      });
    }

    if (usernameInput && btnSaveReport) {
      usernameInput.addEventListener("keypress", (e) => {
        if (e.key === "Enter") {
          btnSaveReport.click();
        }
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.hideResultModal();
      }
    });

    // Quiz Interativo
    document.querySelectorAll(".quiz-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const feedback = document.getElementById("quiz-feedback");
        if (!feedback) return;
        if (e.currentTarget.dataset.correct === "true") {
          feedback.innerHTML =
            "<span style='color: var(--success-bright);'>✓ Correto! O termo Derivativo (Kd) antecipa a aproximação e amortece as oscilações.</span>";
        } else {
          feedback.innerHTML =
            "<span style='color: var(--danger);'>✕ Incorreto. Dica: qual ação responde à velocidade de variação do erro?</span>";
        }
      });
    });

    // Onboarding na primeira visita
    if (!localStorage.getItem("pid_tutorial_done")) {
      this.showOnboarding();
    }

    // Botões de Relevo da Pista (Fase 1)
    document.querySelectorAll(".btn-terrain").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".btn-terrain").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.terrain;
        if (window.Scene3D && window.Scene3D.setTerrainMode) {
          window.Scene3D.setTerrainMode(mode);
        }
        if (window.SIM_STATE) {
          window.SIM_STATE.terrainMode = mode;
        }
        this._updateSlopeReadout(window.SIM_STATE ? window.SIM_STATE.position : 0);
      });
    });

    // Botões de Câmera 3D (Isométrica / Perseguição / Perfil α)
    document.querySelectorAll(".btn-cam-mode").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".btn-cam-mode").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const camMode = btn.dataset.cam;
        if (window.Scene3D && window.Scene3D.setCameraMode) {
          window.Scene3D.setCameraMode(camMode);
        }
      });
    });

    // Botão Vetores de Força 3D
    const btnVectors = document.getElementById("btn-toggle-vectors");
    if (btnVectors) {
      btnVectors.addEventListener("click", () => {
        if (window.Scene3D && window.Scene3D.toggleForceVectors) {
          const active = window.Scene3D.toggleForceVectors();
          btnVectors.classList.toggle("active", active);
        }
      });
    }

    // Toggles de Telemetria Didática (Chart.js)
    const toggleMap = [
      { id: "chk-pv", index: 0 },
      { id: "chk-sp", index: 1 },
      { id: "chk-p", index: 2 },
      { id: "chk-i", index: 3 },
      { id: "chk-d", index: 4 },
      { id: "chk-theory", index: 5 }
    ];
    toggleMap.forEach(({ id, index }) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener("change", (e) => {
          if (window.ChartAnalytics && window.ChartAnalytics.toggleDataset) {
            window.ChartAnalytics.toggleDataset(index, e.target.checked);
          }
        });
      }
    });

    // Interruptor Interativo de Anti-Windup (Clamping vs Windup Real)
    const btnAntiWindup = document.getElementById("btn-toggle-antiwindup");
    const chkAntiWindupChart = document.getElementById("chk-antiwindup-chart");

    const iconShield = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`;
    const iconAlert = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;

    const updateAntiWindupUI = (enabled) => {
      window.SIM_STATE.enableAntiWindup = enabled;
      if (btnAntiWindup) {
        btnAntiWindup.classList.toggle("off", !enabled);
        if (enabled) {
          btnAntiWindup.innerHTML = `${iconShield}<span>Anti-Windup: ON</span>`;
          btnAntiWindup.title = "Anti-Windup ATIVO (Clamping limita a integral para evitar sobressinal). Clique para desligar.";
        } else {
          btnAntiWindup.innerHTML = `${iconAlert}<span>Anti-Windup: OFF</span>`;
          btnAntiWindup.title = "Anti-Windup DESATIVADO (Integral acumula livremente sob saturação -> causa overshoot). Clique para reativar.";
        }
      }
      if (chkAntiWindupChart) {
        chkAntiWindupChart.checked = enabled;
        const span = chkAntiWindupChart.parentElement.querySelector("span");
        if (span) {
          span.style.color = enabled ? "#10B981" : "#EF4444";
          span.textContent = enabled ? "Anti-Windup" : "Anti-Windup (OFF)";
        }
      }
      const chkAntiWindupFlt = document.getElementById("chk-antiwindup-flt");
      if (chkAntiWindupFlt) {
        chkAntiWindupFlt.checked = enabled;
        const spanFlt = chkAntiWindupFlt.parentElement.querySelector("span");
        if (spanFlt) {
          spanFlt.style.color = enabled ? "#10B981" : "#EF4444";
          spanFlt.textContent = enabled ? "Anti-Windup" : "Anti-Windup (OFF)";
        }
      }
    };

    if (btnAntiWindup) {
      btnAntiWindup.addEventListener("click", () => {
        updateAntiWindupUI(!window.SIM_STATE.enableAntiWindup);
      });
    }

    if (chkAntiWindupChart) {
      chkAntiWindupChart.addEventListener("change", (e) => {
        updateAntiWindupUI(e.target.checked);
      });
    }

    this.setPlayButtonState(false);
    this.loadHistoryFromStorage();
  },

  loginUser: function (username) {
    if (!username) return;
    const clean = username.trim();
    if (!clean) return;
    if (window.SIM_STATE) window.SIM_STATE.currentUser = clean;
  },

  showOnboarding: function () {
    const modal = document.getElementById("tutorial-modal");
    const title = document.getElementById("tutorial-title");
    const text = document.getElementById("tutorial-text");
    const stepBadge = document.getElementById("tutorial-step-indicator");
    const nextBtn = document.getElementById("tutorial-next-btn");
    const skipBtn = document.getElementById("tutorial-skip-btn");
    if (!modal) return;

    const steps = [
      {
        title: "Bem-vindo ao PID Simulator 3D!",
        text: "Projete, programe e valide Controladores Proporcionais-Integrais-Derivativos (PID) em uma bancada virtual com dinâmica física real em tempo contínuo.",
      },
      {
        title: "Algoritmo & Presets Didáticos",
        text: "No painel esquerdo, alterne entre os presets <code>P</code>, <code>PD</code>, <code>PI</code> e <code>PID Ótimo</code> ou escreva seu próprio algoritmo em JavaScript usando <code>error</code>, <code>integral</code>, <code>derivative</code> e <code>disturbance</code>.",
      },
      {
        title: "Bancada 3D, Câmeras & Vetores",
        text: "Altere o relevo (Plana, Aclive, Declive, Ondulações), experimente as câmeras <strong>Isométrica</strong>, <strong>Perseguição</strong> e <strong>Perfil α</strong>, e observe os vetores de força e os LEDs reativos do pórtico de meta!",
      },
      {
        title: "Telemetria Analítica & Laudos PDF",
        text: "Acompanhe as curvas temporais, destaque o gráfico em janela flutuante redimensionável e emita relatórios técnicos em PDF ao estabilizar a malha.",
      },
    ];

    let currentStep = 0;

    const closeTutorial = () => {
      modal.style.display = "none";
      localStorage.setItem("pid_tutorial_done", "true");
    };

    const updateStep = () => {
      if (stepBadge) stepBadge.textContent = `PASSO ${currentStep + 1} DE ${steps.length}`;
      title.innerHTML = steps[currentStep].title;
      text.innerHTML = steps[currentStep].text;
      nextBtn.textContent = currentStep === steps.length - 1 ? "Começar Simulação" : "Próximo →";
    };

    modal.style.display = "flex";
    updateStep();

    nextBtn.onclick = () => {
      currentStep++;
      if (currentStep >= steps.length) {
        closeTutorial();
      } else {
        updateStep();
      }
    };

    if (skipBtn) {
      skipBtn.onclick = closeTutorial;
    }
  },

  setSimulationStatus: function (state) {
    const pill = document.getElementById("sim-status-pill");
    const txt = document.getElementById("sim-status-text");
    if (!pill || !txt) return;

    pill.classList.remove("running", "settled");
    if (state === "running") {
      pill.classList.add("running");
      txt.textContent = "SIMULANDO";
    } else if (state === "settled") {
      pill.classList.add("settled");
      txt.textContent = "ESTABILIZADO";
    } else {
      txt.textContent = "EM ESPERA";
    }
  },

  setPlayButtonState: function (isRunning) {
    const btn = document.getElementById("play-btn");
    if (btn) {
      btn.classList.toggle("is-running", isRunning);
      if (isRunning) {
        btn.innerHTML = `
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>
          <span>PAUSA</span>`;
      } else {
        btn.innerHTML = `
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>
          <span>SIMULAR</span>`;
      }
    }
    this.setSimulationStatus(isRunning ? "running" : "idle");
  },

  _updateSlopeReadout: function (pos) {
    const pill = document.getElementById("viewport-slope-pill");
    if (!pill || !window.Scene3D || !window.Scene3D.getElevationAndSlope) return;
    const { angle } = window.Scene3D.getElevationAndSlope(pos || 0);
    const deg = (angle * 180) / Math.PI;
    const sign = deg > 0.05 ? "+" : "";
    pill.innerHTML = `Inclinação α: <strong>${sign}${deg.toFixed(1)}°</strong>`;
  },

  updateTelemetry: function (pos, vel, err, force) {
    const sp = (window.SIM_STATE && window.SIM_STATE.setPoint) ? window.SIM_STATE.setPoint : 600;
    const maxF = (window.SIM_STATE && window.SIM_STATE.maxForce) ? window.SIM_STATE.maxForce : 1500;

    const posStr = pos.toFixed(1);
    const velStr = vel.toFixed(2);
    const errStr = Math.abs(err).toFixed(1);
    const forceStr = force.toFixed(2);

    const posEl = document.getElementById("stat-pos");
    const velEl = document.getElementById("stat-vel");
    const errEl = document.getElementById("stat-err");
    const forceEl = document.getElementById("stat-force");

    if (posEl) posEl.textContent = posStr;
    if (velEl) velEl.textContent = velStr;
    if (errEl) errEl.textContent = errStr;
    if (forceEl) forceEl.textContent = forceStr;

    // Barras de progresso semânticas
    const mPos = document.getElementById("stat-meter-pos");
    const mVel = document.getElementById("stat-meter-vel");
    const mErr = document.getElementById("stat-meter-err");
    const mForce = document.getElementById("stat-meter-force");

    if (mPos) mPos.style.width = `${Math.min(100, Math.max(0, (pos / Math.max(1, sp)) * 100))}%`;
    if (mVel) mVel.style.width = `${Math.min(100, (Math.abs(vel) / 80) * 100)}%`;
    if (mErr) mErr.style.width = `${Math.min(100, (Math.abs(err) / Math.max(1, sp)) * 100)}%`;
    if (mForce) {
      const fPct = Math.min(100, (Math.abs(force) / maxF) * 100);
      mForce.style.width = `${fPct}%`;
      mForce.style.backgroundColor = fPct >= 98 ? "#EF4444" : "";
    }

    // Sincronização imediata com o Painel Direito
    const dPos = document.getElementById("detail-pos");
    const dVel = document.getElementById("detail-vel");
    const dErr = document.getElementById("detail-err");
    const dForce = document.getElementById("detail-force");

    if (dPos) dPos.textContent = `${posStr} m`;
    if (dVel) dVel.textContent = `${velStr} m/s`;
    if (dErr) dErr.textContent = `${errStr} m`;
    if (dForce) dForce.textContent = `${forceStr} N`;

    this._updateSlopeReadout(pos);
  },

  updateDisturbance: function (disturbance) {
    const lvl = window.SIM_STATE ? window.SIM_STATE.currentLevel : 1;
    const terrainMode =
      (window.SIM_STATE && window.SIM_STATE.terrainMode) ||
      (window.Scene3D && window.Scene3D.currentTerrainMode) ||
      "flat";
    const panel = document.getElementById("disturbance-panel");
    const valEl = document.getElementById("disturbance-value");
    const barEl = document.getElementById("disturbance-bar");
    const descEl = document.getElementById("disturbance-desc");

    if (!panel) return;

    const hasDisturbance = lvl >= 2 || (terrainMode !== "flat" && Math.abs(disturbance) > 0.05);
    panel.style.display = hasDisturbance ? "block" : "none";
    if (!hasDisturbance) return;

    if (valEl) valEl.textContent = (disturbance >= 0 ? "+" : "") + disturbance.toFixed(1) + " N";

    if (barEl) {
      const maxForce = lvl === 1 ? 200 : lvl === 2 ? 100 : 1500;
      const pct = Math.min(100, (Math.abs(disturbance) / maxForce) * 100);
      barEl.style.width = pct + "%";
      barEl.style.background = Math.abs(disturbance) > maxForce * 0.6 ? "#EF4444" : "#F59E0B";
      barEl.style.marginLeft = disturbance < 0 ? "auto" : "0";
    }

    if (descEl) {
      const abs = Math.abs(disturbance);
      if (abs < 5) descEl.textContent = "Pista nivelada";
      else if (disturbance < 0) descEl.textContent = "Resistência gravitacional de aclive (-m·g·sin α)";
      else descEl.textContent = "Empuxo gravitacional de declive (+m·g·|sin α|)";
    }
  },

  showError: function (msg) {
    const errBox = document.getElementById("code-error");
    if (errBox) {
      errBox.innerText = "Erro na Malha:\n" + msg;
      errBox.style.display = "block";
    }
  },

  hideError: function () {
    const errBox = document.getElementById("code-error");
    if (errBox) errBox.style.display = "none";
  },

  updateMetrics: function (riseTime, overshoot, settlingTime, error, vel, iae, ise, itae) {
    const riseEl = document.getElementById("rise-time");
    const overEl = document.getElementById("overshoot");
    const errEl = document.getElementById("final-error");
    const settleEl = document.getElementById("settling-time");

    const iaeEl = document.getElementById("metric-iae");
    const iseEl = document.getElementById("metric-ise");
    const itaeEl = document.getElementById("metric-itae");

    if (riseEl) riseEl.textContent = riseTime ? riseTime.toFixed(2) + "s" : "--";
    if (overEl) overEl.textContent = overshoot.toFixed(1) + "%";
    if (errEl) errEl.textContent = Math.abs(error).toFixed(2) + " m";

    const tol = Math.max(window.SIM_STATE.setPoint * 0.04, 1);
    if (settleEl) {
      if (riseTime && Math.abs(vel) < 0.5 && Math.abs(error) <= tol) {
        settleEl.textContent = settlingTime.toFixed(2) + "s";
      } else {
        settleEl.textContent = "Pendente...";
      }
    }

    if (iaeEl && iae !== undefined) iaeEl.textContent = iae.toFixed(1);
    if (iseEl && ise !== undefined) iseEl.textContent = ise.toFixed(0);
    if (itaeEl && itae !== undefined) itaeEl.textContent = itae.toFixed(1);
  },

  updateHistoryUI: function () {
    const historyBody = document.getElementById("history-body");
    if (!historyBody) return;
    historyBody.innerHTML = "";

    const runs = window.SIM_STATE.runHistory || [];
    if (runs.length === 0) {
      const emptyRow = document.createElement("tr");
      emptyRow.innerHTML = `<td colspan="9" style="text-align: center; color: var(--text-dim); padding: 26px;">Nenhuma simulação registrada ainda. Execute um ensaio até estabilizar para registrar os resultados.</td>`;
      historyBody.appendChild(emptyRow);
      return;
    }

    runs.forEach((run) => {
      const row = document.createElement("tr");
      const riseTimeText = run.riseTime ? Number(run.riseTime).toFixed(2) + "s" : "--";
      const overshootText =
        run.overshoot !== undefined && run.overshoot !== null
          ? Number(run.overshoot).toFixed(1) + "%"
          : "--";
      const settlingTimeText = run.settlingTime ? Number(run.settlingTime).toFixed(2) + "s" : "--";
      const finalErrorText =
        run.finalError !== undefined && run.finalError !== null
          ? Math.abs(Number(run.finalError)).toFixed(2) + "m"
          : "--";

      const scoreText =
        run.score !== undefined && run.score !== null
          ? `<strong style="color: var(--accent); font-family: 'JetBrains Mono', monospace;">${Number(run.score).toFixed(1)}</strong>`
          : "--";

      const actionHtml = `
        <div style="display: flex; gap: 6px; align-items: center;">
          <button type="button" class="btn-download-pdf" data-run-id="${run.id}" style="background: var(--accent-dim); border: 1px solid var(--border-accent); border-radius: 5px; padding: 3px 8px; cursor: pointer; color: var(--accent); font-weight: 700; font-size: 0.82em; display: inline-flex; align-items: center; gap: 4px;" title="Baixar Laudo Técnico PDF">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> PDF
          </button>
          <button type="button" class="btn-download-csv" data-run-id="${run.id}" style="background: var(--bg-card); border: 1px solid var(--border-strong); border-radius: 5px; padding: 3px 8px; cursor: pointer; color: var(--text-secondary); font-weight: 600; font-size: 0.82em; display: inline-flex; align-items: center; gap: 4px;" title="Exportar CSV da Rodada">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> CSV
          </button>
        </div>
      `;

      row.innerHTML = `
        <td><input type="radio" name="export_run_id" value="${run.id}" style="cursor: pointer; accent-color: var(--accent);"></td>
        <td class="mono"><strong>#${run.id}</strong></td>
        <td><span class="run-level-badge">${run.level || "Carro 3D"}</span></td>
        <td class="mono">${riseTimeText}</td>
        <td class="mono">${overshootText}</td>
        <td class="mono">${settlingTimeText}</td>
        <td class="mono">${finalErrorText}</td>
        <td>${scoreText}</td>
        <td>${actionHtml}</td>
      `;
      historyBody.appendChild(row);
    });

    historyBody.querySelectorAll(".btn-download-pdf").forEach((btn) => {
      btn.onclick = () => this.downloadRunPDF(btn.getAttribute("data-run-id"));
    });

    historyBody.querySelectorAll(".btn-download-csv").forEach((btn) => {
      btn.onclick = () => this.downloadRunCSV(btn.getAttribute("data-run-id"));
    });
  },

  loadHistoryFromStorage: function () {
    try {
      const stored = localStorage.getItem("pid_simulator_run_history");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          window.SIM_STATE.runHistory = parsed;
        }
      }
    } catch (e) {
      console.warn("Erro ao carregar histórico do localStorage:", e);
      window.SIM_STATE.runHistory = [];
    }
    this.updateHistoryUI();
  },

  saveRunToStorage: function (payload, score, runId) {
    const finalScore =
      score !== undefined && score !== null
        ? score
        : this._calculateScore
        ? this._calculateScore(payload)
        : 100.0;

    const calculatedId =
      runId || ((window.SIM_STATE.runHistory ? window.SIM_STATE.runHistory.length : 0) + 1);

    const runData = {
      id: calculatedId,
      score: finalScore,
      username: payload.username || (window.SIM_STATE && window.SIM_STATE.currentUser) || "Anônimo",
      level: payload.level_name,
      riseTime: payload.rise_time,
      overshoot: payload.overshoot,
      settlingTime: payload.settling_time,
      finalError: payload.final_error,
      iae: payload.iae,
      ise: payload.ise,
      itae: payload.itae,
      codeSnippet: payload.code_snippet,
      timeSeries: payload.time_series || [],
      prevTimeSeries: payload.prev_time_series || null,
      date: new Date().toISOString()
    };

    if (!window.SIM_STATE.runHistory) {
      window.SIM_STATE.runHistory = [];
    }
    window.SIM_STATE.runHistory.push(runData);

    try {
      const historyToSave = window.SIM_STATE.runHistory.slice(-50);
      localStorage.setItem("pid_simulator_run_history", JSON.stringify(historyToSave));
    } catch (e) {
      console.warn("Falha ao salvar histórico no localStorage:", e);
    }

    this.updateHistoryUI();
  },

  clearHistory: function () {
    if (confirm("Deseja realmente limpar todo o histórico de simulações salvo no seu navegador?")) {
      window.SIM_STATE.runHistory = [];
      localStorage.removeItem("pid_simulator_run_history");
      this.updateHistoryUI();
    }
  },

  downloadRunPDF: async function (runId) {
    const run = (window.SIM_STATE.runHistory || []).find((r) => String(r.id) === String(runId));
    if (!run) {
      alert("Rodada não encontrada no histórico.");
      return;
    }

    const payload = {
      run_id: run.id,
      username: run.username || (window.SIM_STATE && window.SIM_STATE.currentUser) || "Anônimo",
      level_name: run.level || "Carro na Pista 3D",
      rise_time: run.riseTime,
      overshoot: run.overshoot,
      settling_time: run.settlingTime,
      final_error: run.finalError,
      iae: run.iae,
      ise: run.ise,
      itae: run.itae,
      code_snippet: run.codeSnippet || "",
      time_series: run.timeSeries || [],
      prev_time_series: run.prevTimeSeries || null,
      score: run.score,
      created_at: run.date || new Date().toISOString()
    };

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/runs/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error("Erro ao gerar relatório no backend.");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `relatorio_run_${run.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Falha ao baixar PDF:", err);
      alert("Não foi possível gerar o PDF. Verifique se o backend FastAPI está ativo na porta 8081.");
    }
  },

  downloadRunCSV: function (runId) {
    const run = (window.SIM_STATE.runHistory || []).find((r) => String(r.id) === String(runId));
    if (!run || !run.timeSeries || run.timeSeries.length === 0) {
      alert("Telemetria temporal não disponível para esta rodada.");
      return;
    }
    this.exportTimeSeriesToCSV(run.timeSeries, `run_${run.id}_telemetria.csv`);
  },

  exportTimeSeriesToCSV: function (timeSeries, filename) {
    const headers = [
      "time_s", "position_y", "setpoint_r", "error_e", "force_u", "u_p", "u_i", "u_d", "disturbance"
    ];
    const rows = timeSeries.map((pt) => [
      (pt.time || 0).toFixed(3),
      (pt.position || 0).toFixed(3),
      (pt.setpoint || 0).toFixed(3),
      (pt.error || 0).toFixed(3),
      (pt.force || 0).toFixed(3),
      (pt.u_p || 0).toFixed(3),
      (pt.u_i || 0).toFixed(3),
      (pt.u_d || 0).toFixed(3),
      (pt.disturbance || 0).toFixed(3)
    ].join(","));

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename || "telemetria.csv");
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  _modalPendingPayload: null,

  _calculateScore: function (payload) {
    const sp = Math.abs(window.SIM_STATE ? window.SIM_STATE.setPoint : 600) || 600;
    const maxRise = Math.max(3.0, 0.01 * sp + 1.0);
    const maxSettle = Math.max(5.0, 0.02 * sp + 3.0);

    let score = 100.0;

    if (payload.final_error !== undefined && payload.final_error !== null) {
      score -= Math.abs(payload.final_error) * 6.0;
    }
    if (payload.overshoot > 5.0) {
      score -= (payload.overshoot - 5.0) * 1.5;
    }
    if (payload.rise_time !== null && payload.rise_time !== undefined) {
      if (payload.rise_time > maxRise) {
        score -= (payload.rise_time - maxRise) * 2.0;
      }
    } else {
      score -= 30.0;
    }
    if (payload.settling_time !== null && payload.settling_time !== undefined) {
      if (payload.settling_time > maxSettle) {
        score -= (payload.settling_time - maxSettle) * 2.5;
      }
    } else {
      score -= 40.0;
    }

    return Math.max(0.0, Math.min(100.0, Math.round(score * 10) / 10));
  },

  showResultModal: function (payload) {
    this._modalPendingPayload = payload;
    this.setSimulationStatus("settled");

    const modal = document.getElementById("result-modal");
    if (modal) {
      // Preenche resumo de métricas no modal
      const riseEl = document.getElementById("modal-stat-rise");
      const overEl = document.getElementById("modal-stat-over");
      const settleEl = document.getElementById("modal-stat-settle");

      if (riseEl) riseEl.textContent = payload.rise_time ? `${payload.rise_time.toFixed(2)}s` : "--";
      if (overEl) overEl.textContent = payload.overshoot !== undefined ? `${payload.overshoot.toFixed(1)}%` : "--";
      if (settleEl) settleEl.textContent = payload.settling_time ? `${payload.settling_time.toFixed(2)}s` : "--";

      modal.style.display = "flex";

      const usernameInput = document.getElementById("modal-username");
      if (usernameInput) {
        if (window.SIM_STATE && window.SIM_STATE.currentUser) {
          usernameInput.value = window.SIM_STATE.currentUser;
        }
        setTimeout(() => usernameInput.focus(), 80);
      }
    }
  },

  hideResultModal: function () {
    const modal = document.getElementById("result-modal");
    if (modal) modal.style.display = "none";
  },

  saveRunLocal: function (payload) {
    this.saveRunToStorage(payload);
  },

  submitRunToBackend: async function (payload) {
    const nextRunId =
      ((window.SIM_STATE && window.SIM_STATE.runHistory) ? window.SIM_STATE.runHistory.length : 0) + 1;
    payload.run_id = nextRunId;

    const prevRun = (window.SIM_STATE.runHistory || [])
      .slice()
      .reverse()
      .find((r) => r.level === payload.level_name && r.timeSeries && r.timeSeries.length > 0);
    if (prevRun) {
      payload.prev_time_series = prevRun.timeSeries;
    }

    const localScore = this._calculateScore ? this._calculateScore(payload) : 100.0;
    payload.score = localScore;

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/runs/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (!res.ok) throw new Error("Erro ao gerar relatório no backend.");

      const serverScoreHeader = res.headers.get("X-Run-Score");
      const finalScore = serverScoreHeader ? parseFloat(serverScoreHeader) : localScore;

      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const downloadLink = document.createElement("a");
      downloadLink.href = blobUrl;
      downloadLink.download = `relatorio_run_${nextRunId}.pdf`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.URL.revokeObjectURL(blobUrl);

      this.saveRunToStorage(payload, finalScore, nextRunId);
    } catch (err) {
      console.warn("Backend indisponível para gerar PDF:", err);
      alert(
        "A simulação foi concluída e salva no seu histórico local! (O servidor de geração de PDF não respondeu neste momento)."
      );
      this.saveRunToStorage(payload, localScore, nextRunId);
    }
  },

  updateLeaderboardUI: function () {
    // Leaderboard desativado
  }
};
