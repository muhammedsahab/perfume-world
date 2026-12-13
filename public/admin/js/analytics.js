(function () {
  var chart = document.getElementById("qaChart");
  var labels = document.getElementById("qaChartLabels");
  var dataEl = document.getElementById("qaDailyData");
  if (!chart || !labels || !dataEl) return;

  var series = [];
  try { series = JSON.parse(dataEl.textContent || "[]"); } catch (e) { series = []; }

  var fmt = function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); };

  function bucketize(mode) {
    if (mode === "weekly") {
      var weeks = [];
      for (var i = 0; i < series.length; i += 7) {
        var slice = series.slice(i, i + 7);
        weeks.push({
          label: slice[0].dayLabel,
          title: slice[0].date + " to " + slice[slice.length - 1].date,
          revenue: slice.reduce(function (s, d) { return s + d.revenue; }, 0),
        });
      }
      return weeks;
    }
    if (mode === "monthly") {
      var months = new Map();
      series.forEach(function (d) {
        var key = String(d.date).slice(0, 7);
        var cur = months.get(key) || { label: d.dayLabel.slice(-3), title: "", revenue: 0 };
        cur.title = key;
        cur.revenue += d.revenue;
        months.set(key, cur);
      });
      return Array.from(months.values());
    }
    return series.map(function (d) {
      return { label: d.label, title: d.dayLabel + " - " + fmt(d.revenue), revenue: d.revenue };
    });
  }

  function render(mode) {
    var data = bucketize(mode);
    var max = Math.max(1, ...data.map(function (d) { return d.revenue; }));
    var peakIdx = data.findIndex(function (d) { return d.revenue === max; });

    chart.innerHTML = "";
    labels.innerHTML = "";
    var labelEvery = Math.max(1, Math.ceil(data.length / 7));

    data.forEach(function (d, i) {
      var wrap = document.createElement("div");
      wrap.className = "qa-bar-wrap";
      var bar = document.createElement("div");
      bar.className = "qa-bar" + (i === peakIdx && d.revenue > 0 ? " peak" : "");
      bar.style.height = Math.max(1, Math.round((d.revenue / max) * 100)) + "%";
      bar.title = d.title + " - " + fmt(d.revenue);
      wrap.appendChild(bar);
      chart.appendChild(wrap);

      var lab = document.createElement("span");
      lab.textContent = i % labelEvery === 0 ? d.label : "";
      labels.appendChild(lab);
    });

    document.querySelectorAll(".qa-seg button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.bucket === mode);
    });
  }

  document.querySelectorAll(".qa-seg button").forEach(function (b) {
    b.addEventListener("click", function () { render(b.dataset.bucket); });
  });

  render(document.querySelector(".qa-seg button.active")?.dataset.bucket || "daily");
})();
