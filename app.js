(function dashboard() {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const data = window.ANQING_DATA;
  if (!data) {
    const message = byId("loading");
    message.textContent = "地图数据未载入。请将看板文件夹完整解压后重新打开。";
    message.hidden = false;
    return;
  }
  const { years, periods, classes, total } = data;
  const changeGroups = [
    { code: 1, name: "类别一致", color: "#e6ecef" },
    { code: 2, name: "其他转移", color: "#b8b9a7" },
    { code: 3, name: "耕地 → 林地", color: "#367a6a" },
    { code: 4, name: "林地 → 耕地", color: "#d6a144" },
    { code: 5, name: "耕地 → 不透水面", color: "#ad3861" },
    { code: 6, name: "不透水面 → 耕地", color: "#4e73ac" },
  ];
  const specificChanges = new Map([[12, 3], [21, 4], [18, 5], [81, 6]]);
  const className = (code) => classes[code - 1].name;
  const mode = () => state.layer.includes("-") ? "change" : "land";
  const title = (key) => `${key.replace("-", "–")} 年`;
  const format = (n, digits = 2) => Number(n).toLocaleString("zh-CN", {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
  const signed = (n) => `${n > 0 ? "+" : ""}${format(n)}`;
  const percent = (n) => `${format(n * 100 / total, 1)}%`;
  const transitionName = (from, to) => `${className(from)} → ${className(to)}`;
  const groupFor = (code) => specificChanges.get(code) ?? (Math.floor(code / 10) === code % 10 ? 1 : 2);

  const state = { layer: String(years.at(-1)), selection: null, zoom: 1, x: 0, y: 0, boundaries: true };
  const viewport = byId("viewport");
  const canvas = byId("map");
  const dialog = byId("details-dialog");
  const cache = new Map();
  let mapData;
  let displayedLayer;
  let painted;
  let placement;
  let drawVersion = 0;
  let drag;
  let detailButton;
  let trendObserver;

  function swatch(color) {
    return `<i aria-hidden="true" class="swatch" style="--swatch:${color}"></i>`;
  }

  function updateLayers() {
    byId("layer-list").innerHTML = [
      ["土地覆盖分布", years.map(String)], ["相邻期地类转移", periods],
    ].map(([heading, keys]) => `<section class="layer-group"><h3>${heading}</h3>${keys.map((key) =>
      `<button class="layer-button" data-layer="${key}" aria-pressed="${key === state.layer}"><i class="layer-icon" aria-hidden="true"></i>${title(key)}</button>`
    ).join("")}</section>`).join("");
  }

  function updateLegend() {
    const isLand = mode() === "land";
    const kind = isLand ? "class" : "group";
    const items = isLand ? classes : changeGroups;
    byId("legend-title").textContent = isLand ? "地类图例" : "转移类型";
    byId("clear-filter").hidden = !state.selection;
    byId("legend").innerHTML = items.map(({ code, name, color }) => {
      const selected = state.selection?.kind === kind && state.selection.code === code;
      const empty = isLand && data.area[state.layer][code - 1] === 0;
      return `<button class="legend-row" data-filter="${kind}:${code}" aria-pressed="${selected}">
        ${swatch(color)}<span>${name}</span>${empty ? "<small>未检出</small>" : ""}</button>`;
    }).join("");
  }

  function lead(label, value, subline, negative = false) {
    return `<div class="summary-lead"><span>${label}</span><strong class="${negative ? "negative" : ""}">${value}</strong>
      <b>km²</b><p>${subline}</p></div>`;
  }

  function updateAnalysis() {
    trendObserver?.disconnect();
    const holder = byId("analysis-body");
    if (mode() === "land") {
      const volumes = data.area[state.layer];
      const ordered = [...classes].sort((a, b) => volumes[b.code - 1] - volumes[a.code - 1]);
      const current = state.selection?.kind === "class" ? classes[state.selection.code - 1] : ordered[0];
      const area = volumes[current.code - 1];
      holder.innerHTML = lead(state.selection ? current.name : `面积最大的地类 · ${current.name}`,
        format(area), `占三期共同有效范围 ${percent(area)} · 总面积 ${format(total)} km²`) +
        `<section class="analysis-section"><h3>地类面积</h3>${ordered.map(({ code, name, color }) =>
          `<button class="rank-row" data-filter="class:${code}" aria-pressed="${state.selection?.code === code}"
            style="--swatch:${color};--width:${100 * volumes[code - 1] / volumes[ordered[0].code - 1]}%">
            ${swatch(color)}<span>${name}</span><b>${format(volumes[code - 1])}</b><span class="rank-track"><i></i></span>
          </button>`).join("")}</section>` +
        `<section class="trend"><h3>${current.name}面积 · 2020–2026</h3>
           <canvas id="trend" role="img" aria-label="${years.map((year) => `${year} 年 ${format(data.area[year][current.code - 1])} 平方千米`).join("，")}"></canvas></section>`;
      const trend = byId("trend");
      const plot = () => drawTrend(trend, years.map((year) => data.area[year][current.code - 1]), current.color);
      trendObserver = new ResizeObserver(plot);
      trendObserver.observe(trend);
      plot();
      return;
    }

    const stats = data.summaries[state.layer];
    const flows = data.transfers[state.layer];
    const changed = flows.filter(([a, b]) => a !== b).sort((a, b) => b[2] - a[2]);
    let summary = lead("不透水面净变化", signed(stats.impervious_net_km2),
      `全部地类变化 ${format(stats.all_classes_changed_pct, 1)}%`, stats.impervious_net_km2 < 0);
    if (state.selection) {
      const { kind, code } = state.selection;
      const selected = flows.filter(([a, b]) => kind === "pair" ? 10 * a + b === code : groupFor(10 * a + b) === code);
      const heading = kind === "pair" ? transitionName(Math.floor(code / 10), code % 10) : changeGroups[code - 1].name;
      const amount = selected.reduce((sum, row) => sum + row[2], 0);
      summary = lead(heading, format(amount), `占三期共同有效范围 ${percent(amount)}`);
    }
    holder.innerHTML = summary +
      `<div class="metric-list"><div class="metric"><span>不透水面转入</span><b>${format(stats.impervious_gain_km2)}</b></div>
      <div class="metric"><span>不透水面转出</span><b>${format(stats.impervious_loss_km2)}</b></div>
      <div class="metric"><span>耕地 → 不透水面</span><b>${format(stats.cropland_to_impervious_km2)}</b></div></div>` +
      `<section class="analysis-section"><h3>主要转移方向</h3>${changed.slice(0, 6).map(([from, to, amount]) => {
        const code = 10 * from + to;
        const color = changeGroups[groupFor(code) - 1].color;
        return `<button class="rank-row" data-filter="pair:${code}" aria-pressed="${state.selection?.kind === "pair" && state.selection.code === code}"
          style="--swatch:${color};--width:${100 * amount / changed[0][2]}%">
          ${swatch(color)}<span>${transitionName(from, to)}</span><b>${format(amount)}</b>
          <span class="rank-track"><i></i></span>
        </button>`;
      }).join("")}<button class="outline-button analysis-cta" data-details>查看转移矩阵</button></section>
      <p class="note">转移面积来自三期共同范围内的分类结果。耕地转为不透水面的区域可用于影像复核。</p>`;
  }

  function drawTrend(element, values, color) {
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (!width || !height) return;
    const ctx = sizeCanvas(element, width, height);
    const maximum = Math.max(...values);
    const minimum = Math.min(...values);
    const range = Math.max(maximum - minimum, maximum * 0.08, 1);
    const points = values.map((value, index) => [31 + (width - 62) * index / 2, 70 - (value - minimum) / range * 40]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#d3e1d6";
    ctx.beginPath();
    ctx.moveTo(9, 76);
    ctx.lineTo(width - 9, 76);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.font = "10px 'Segoe UI', sans-serif";
    points.forEach(([x, y], index) => {
      ctx.beginPath();
      ctx.arc(x, y, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = "#3e564c";
      ctx.fillText(format(values[index], 0), x, y - 9);
      ctx.fillText(years[index], x, 91);
    });
  }

  function sizeCanvas(element, width, height) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (element.width !== w || element.height !== h) {
      element.width = w;
      element.height = h;
    }
    const context = element.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    return context;
  }

  function decode(key) {
    if (!cache.has(key)) {
      const image = new Image();
      image.src = data.maps[key];
      const promise = image.decode().then(() => {
        const frame = document.createElement("canvas");
        frame.width = image.width;
        frame.height = image.height;
        const ctx = frame.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
        const pixels = new Uint8Array(image.width * image.height);
        for (let index = 0; index < pixels.length; index++) pixels[index] = rgba[index * 4];
        return { pixels, width: image.width, height: image.height };
      });
      cache.set(key, promise);
    }
    return cache.get(key);
  }

  function selectionMatches(code) {
    if (!state.selection) return true;
    const { kind, code: selected } = state.selection;
    return kind === "group" ? groupFor(code) === selected : code === selected;
  }

  function colorTable() {
    const land = mode() === "land";
    return Array.from({ length: 100 }, (_, code) => {
      if (!code || (land && code > 9)) return [0, 0, 0, 0];
      if (!selectionMatches(code)) return [192, 202, 190, 130];
      const style = land ? classes[code - 1] : changeGroups[groupFor(code) - 1];
      const number = Number.parseInt(style.color.slice(1), 16);
      return [number >> 16, (number >> 8) & 255, number & 255, 255];
    });
  }

  async function updateMap() {
    const version = ++drawVersion;
    const message = byId("loading");
    if (displayedLayer !== state.layer) {
      message.textContent = "正在读取图层…";
      message.hidden = false;
    }
    try {
      const decoded = await decode(state.layer);
      if (version !== drawVersion) return;
      mapData = decoded;
      const { pixels, width, height } = decoded;
      painted = document.createElement("canvas");
      painted.width = width;
      painted.height = height;
      const ctx = painted.getContext("2d");
      const raster = ctx.createImageData(width, height);
      const table = colorTable();
      const rgba = raster.data;
      for (let index = 0; index < pixels.length; index++) {
        const [r, g, b, a] = table[pixels[index]];
        const offset = index * 4;
        rgba[offset] = r;
        rgba[offset + 1] = g;
        rgba[offset + 2] = b;
        rgba[offset + 3] = a;
      }
      ctx.putImageData(raster, 0, 0);
      displayedLayer = state.layer;
      message.hidden = true;
      drawMap();
    } catch (error) {
      if (version !== drawVersion) return;
      message.textContent = "图层未能显示。请刷新页面或重新解压看板文件夹。";
      message.hidden = false;
      console.error(error);
    }
  }

  function drawBoundaries(ctx, frame) {
    const { left, top, width, height } = frame;
    const stroke = (rings, style, lineWidth) => {
      ctx.beginPath();
      for (const ring of rings) {
        ring.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(left + x * width, top + y * height);
          else ctx.lineTo(left + x * width, top + y * height);
        });
        ctx.closePath();
      }
      ctx.strokeStyle = style;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    if (state.boundaries) stroke(data.outline.districts, "#2446398e", 0.65);
    stroke(data.outline.outline, "#244638", 1.05);
    if (!state.boundaries || width < 280) return;
    ctx.font = "600 11px 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#f6f8ef";
    ctx.lineWidth = 3;
    ctx.fillStyle = "#254034";
    for (const [name, x, y] of data.outline.labels) {
      ctx.strokeText(name, left + x * width, top + y * height);
      ctx.fillText(name, left + x * width, top + y * height);
    }
  }

  function drawMap() {
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (!w || !h || !painted) return;
    const ctx = sizeCanvas(canvas, w, h);
    const [west, south, east, north] = data.outline.bounds;
    const aspect = (east - west) / (north - south);
    const fitHeight = Math.min(h * 0.879, (w * 0.89) / aspect);
    const width = fitHeight * aspect * state.zoom;
    const height = fitHeight * state.zoom;
    const left = (w - width) / 2 + state.x;
    const top = (h - height) / 2 + state.y;
    placement = { left, top, width, height };
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(painted, left, top, width, height);
    drawBoundaries(ctx, placement);
    const metresPerPixel = (east - west) / width;
    const metres = [250, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000].reduce((best, value) =>
      Math.abs(value / metresPerPixel - 62) < Math.abs(best / metresPerPixel - 62) ? value : best);
    byId("scale").querySelector("i").style.width = `${metres / metresPerPixel}px`;
    byId("scale").querySelector("span").textContent = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
  }

  function zoomBy(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const updated = Math.min(12, Math.max(0.8, state.zoom * factor));
    const change = updated / state.zoom;
    const anchorX = x - viewport.clientWidth / 2;
    const anchorY = y - viewport.clientHeight / 2;
    state.x = anchorX + (state.x - anchorX) * change;
    state.y = anchorY + (state.y - anchorY) * change;
    state.zoom = updated;
    drawMap();
  }

  function inspectPointer(x, y) {
    if (!placement || !mapData || displayedLayer !== state.layer) return;
    const { left, top, width, height } = placement;
    const u = (x - left) / width;
    const v = (y - top) / height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      byId("inspect").hidden = true;
      byId("point-status").textContent = "将指针移到地图上查看位置";
      return;
    }
    const [west, south, east, north] = data.outline.bounds;
    const projectedX = (west + (east - west) * u) / 1000;
    const projectedY = (north - (north - south) * v) / 1000;
    byId("point-status").textContent = `X ${format(projectedX, 1)} km · Y ${format(projectedY, 1)} km`;
    const pixel = mapData.pixels[Math.floor(v * mapData.height) * mapData.width + Math.floor(u * mapData.width)];
    const inspect = byId("inspect");
    inspect.hidden = !pixel;
    if (pixel) {
      inspect.textContent = mode() === "land" ? `预览位置 · ${className(pixel)}` :
        `预览位置 · ${transitionName(Math.floor(pixel / 10), pixel % 10)}`;
    }
  }

  function update() {
    const land = mode() === "land";
    byId("layer-kicker").textContent = land ? "土地覆盖分布" : "地类转移分布";
    byId("layer-title").textContent = title(state.layer);
    byId("open-details").innerHTML = land ? '统计表 <span aria-hidden="true">↗</span>' :
      '转移矩阵 <span aria-hidden="true">↗</span>';
    byId("inspect").hidden = true;
    updateLayers();
    updateLegend();
    updateAnalysis();
    updateMap();
  }

  function detailsRows() {
    const query = byId("table-search").value.trim().replace(/[→\-—\s]/g, "");
    const searchable = (value) => value.replace(/[→\-—\s]/g, "").includes(query);
    if (mode() === "land") {
      return classes.filter(({ name }) => searchable(name)).map(({ code, name }) =>
        [code, name, data.area[state.layer][code - 1]]);
    }
    return data.transfers[state.layer].filter(([from, to]) => searchable(transitionName(from, to)))
      .sort((a, b) => b[2] - a[2]);
  }

  function renderDetails() {
    const land = mode() === "land";
    const query = byId("table-search").value.trim();
    const records = detailsRows();
    byId("details-title").textContent = `${title(state.layer)}${land ? " · 地类面积" : " · 地类转移"}`;
    const details = byId("table-view");
    const markup = [];
    if (!land && !query) {
      const flows = data.transfers[state.layer];
      markup.push(`<h3>转移矩阵 · 行为期初、列为期末（km²）</h3><table class="data-table matrix-table">
        <thead><tr><th scope="col">期初 / 期末</th>${classes.map(({ name }) => `<th scope="col">${name}</th>`).join("")}</tr></thead>
        <tbody>${classes.map(({ code, name }) => `<tr><th scope="row">${name}</th>${classes.map(({ code: end }) => {
          const amount = flows[(code - 1) * 9 + end - 1][2];
          const intensity = Math.log10(1 + amount) / Math.log10(5001);
          return `<td style="background:rgba(26,110,83,${intensity * .88});color:${intensity > .72 ? "#fff" : "#21362e"}">
            <button class="cell-button" data-detail-filter="pair:${code * 10 + end}" title="${transitionName(code, end)} · ${format(amount, 4)} km²">${amount === 0 ? "—" : amount < 0.1 ? "&lt;0.1" : format(amount, 1)}</button>
          </td>`;
        }).join("")}</tr>`).join("")}</tbody></table><h3>转移明细</h3>`);
    }
    if (!records.length) {
      markup.push('<p class="note">没有找到匹配的地类。请调整搜索词。</p>');
    } else {
      markup.push(`<table class="data-table"><thead><tr>${(land ? ["编码", "地类", "面积（km²）"] : ["期初地类", "期末地类", "面积（km²）"])
        .map((heading) => `<th scope="col">${heading}</th>`).join("")}</tr></thead>
        <tbody>${records.map(([from, to, amount]) => `<tr><td>${land ? from : className(from)}</td>
          <td><button class="table-select" data-detail-filter="${land ? `class:${from}` : `pair:${10 * from + to}`}">${land ? to : className(to)}</button></td>
          <td>${format(amount, 4)}</td></tr>`).join("")}</tbody></table>`);
    }
    details.innerHTML = markup.join("");
    byId("download-csv").disabled = !records.length;
  }

  function openDetails(button) {
    detailButton = button;
    byId("table-search").value = "";
    renderDetails();
    dialog.showModal();
  }

  function downloadDetails() {
    const land = mode() === "land";
    const header = land ? "地类编码,地类,面积（km²）" : "期初编码,期初地类,期末编码,期末地类,面积（km²）";
    const lines = detailsRows().map(([from, to, amount]) =>
      (land ? [from, to, amount.toFixed(4)] : [from, className(from), to, className(to), amount.toFixed(4)]).join(","));
    const url = URL.createObjectURL(new Blob(["\ufeff" + [header, ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `安庆_${state.layer}_${land ? "地类面积" : "转移明细"}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function filter(expression, resetIfSame = true) {
    const [kind, value] = expression.split(":");
    const code = Number(value);
    const same = state.selection?.kind === kind && state.selection.code === code;
    state.selection = same && resetIfSame ? null : { kind, code };
    update();
  }

  const views = ["workspace", "gallery", "workflow"];
  function showView(active) {
    for (const view of views) {
      byId(view + "-tab").setAttribute("aria-pressed", view === active);
      byId(view).hidden = view !== active;
    }
    if (active === "workspace") drawMap();
  }

  function refreshFocus(source, selector) {
    if (document.activeElement !== document.body) return;
    const replacement = source.closest(".analysis") ? document.querySelector(`.analysis ${selector}`) : document.querySelector(selector);
    replacement?.focus({ preventScroll: true });
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.layer) {
      state.layer = button.dataset.layer;
      state.selection = null;
      update();
      refreshFocus(button, `[data-layer="${state.layer}"]`);
    } else if (button.dataset.filter) {
      filter(button.dataset.filter);
      refreshFocus(button, `[data-filter="${button.dataset.filter}"]`);
    } else if (button.dataset.detailFilter) {
      dialog.close();
      filter(button.dataset.detailFilter, false);
      byId("open-details").focus();
    } else if (button.hasAttribute("data-details")) {
      openDetails(button);
    }
  });

  byId("open-details").addEventListener("click", (event) => openDetails(event.currentTarget));
  byId("clear-filter").addEventListener("click", () => {
    state.selection = null;
    update();
    byId("legend").querySelector("button").focus();
  });
  byId("show-boundary").addEventListener("change", (event) => {
    state.boundaries = event.target.checked;
    drawMap();
  });
  byId("zoom-in").addEventListener("click", () => zoomBy(1.35));
  byId("zoom-out").addEventListener("click", () => zoomBy(1 / 1.35));
  byId("reset-view").addEventListener("click", () => {
    Object.assign(state, { x: 0, y: 0, zoom: 1 });
    drawMap();
  });
  for (const view of views) {
    byId(view + "-tab").addEventListener("click", () => showView(view));
  }
  for (const button of document.querySelectorAll("[data-example]")) {
    const period = button.dataset.example;
    const area = data.summaries[period].cropland_to_impervious_km2;
    button.textContent = title(period) + " · " + format(area) + " km²";
    button.addEventListener("click", () => {
      state.layer = period;
      showView("workspace");
      filter("pair:18", false);
      byId("layer-title").scrollIntoView({ block: "nearest" });
      byId("workspace-tab").focus({ preventScroll: true });
    });
  }
  byId("table-search").addEventListener("input", renderDetails);
  byId("download-csv").addEventListener("click", downloadDetails);
  dialog.querySelector(".close-dialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => detailButton?.focus());

  const localPoint = (event) => {
    const rect = viewport.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };
  viewport.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.18 : 1 / 1.18, ...localPoint(event));
  }, { passive: false });
  viewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target !== canvas) return;
    drag = { id: event.pointerId, startX: event.clientX - state.x, startY: event.clientY - state.y };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("dragging");
  });
  viewport.addEventListener("pointermove", (event) => {
    if (drag?.id === event.pointerId) {
      state.x = event.clientX - drag.startX;
      state.y = event.clientY - drag.startY;
      drawMap();
    }
    inspectPointer(...localPoint(event));
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    viewport.addEventListener(name, () => {
      drag = null;
      viewport.classList.remove("dragging");
    });
  }
  viewport.addEventListener("pointerleave", () => { byId("inspect").hidden = true; });
  viewport.addEventListener("keydown", (event) => {
    if (event.target !== viewport) return;
    const steps = { ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24] };
    const step = steps[event.key];
    if (step) {
      event.preventDefault();
      state.x += step[0];
      state.y += step[1];
      drawMap();
    } else if (["+", "=", "-"].includes(event.key)) {
      event.preventDefault();
      zoomBy(event.key === "-" ? 1 / 1.35 : 1.35);
    }
  });
  new ResizeObserver(drawMap).observe(viewport);

  const captions = ["三期土地覆盖空间分布", "地类转移与耕地转为不透水面的空间分布", "主要地类面积与不透水面增减",
    "相邻时期土地覆盖转移矩阵", "安庆市农业与林业生产背景"];
  byId("figure-list").innerHTML = data.figureNames.map((name, index) =>
    `<a class="figure-card" href="figures/${name}" target="_blank" rel="noopener"><img src="figures/${name}" alt="${captions[index]}" loading="lazy">
      <span>${captions[index]} ↗</span></a>`).join("");

  update();
})();

