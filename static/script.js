let dashboardChart = null;
let lineChart = null;        // Global variable for the line chart
let lineChartLabels = [];    // Keep timestamps
let lineChartData = [];      // Keep number of waiting patients


function updateDashboard(data) {
    const treatedPatients = data.patients.filter(p => p.status === "completed").length;
    const waitingPatients = data.patients.filter(p => p.status === "waiting" || p.status === "paused").length;

    let avgRemaining = 0;
    const ongoingPatients = data.patients.filter(p => p.status !== "completed");
    if(ongoingPatients.length > 0){
        avgRemaining = Math.round(
            ongoingPatients.reduce((sum, p) => sum + p.remaining_time, 0) / ongoingPatients.length
        );
    }

    const chartData = {
        labels: ["Treated", "Waiting", "Avg Remaining Time"],
        datasets: [{
            label: "Patients",
            data: [treatedPatients, waitingPatients, avgRemaining],
            backgroundColor: ["#28a745","#ffc107","#17a2b8"]
        }]
    };

    if(dashboardChart) {
        // Only update data
        dashboardChart.data.datasets[0].data = chartData.datasets[0].data;
        dashboardChart.update();
    } else {
        // Create chart for the first time
        const ctx = document.getElementById('dashboardChart').getContext('2d');
        dashboardChart = new Chart(ctx, {
            type: 'bar',
            data: chartData,
            options: {
                responsive: true,
                plugins: {
                    legend: { display: false },
                    title: {
                        display: true,
                        text: 'Hospital Queue Dashboard'
                    }
                },
                scales: {
                    y: { beginAtZero: true }
                }
            }
        });
    }
}



const pollInterval = 1000;
let timer = null;

const nameField = document.getElementById('name');
const burstField = document.getElementById('burst');
const priorityField = document.getElementById('priority');
const addForm = document.getElementById('addForm');

// Fetch and update patient table
async function fetchStatus() {
  const res = await fetch('/api/status');
  const data = await res.json();
  updateUI(data);
  updateDashboard(data);
  updateLineChart(data);
}

// Update UI with patients and progress bars
function updateUI(data) {
  const tbody = document.querySelector('#queueTable tbody');
  tbody.innerHTML = '';

  data.patients.sort((a,b)=>{
    const order = {"treating":0,"waiting":1,"paused":2,"completed":3};
    return order[a.status]-order[b.status] || a.priority-b.priority;
  });

  data.patients.forEach(p=>{
    // Progress calculation
    const progress = p.burst_time > 0 
      ? Math.floor(((p.burst_time - p.remaining_time)/p.burst_time)*100) 
      : 0;

    // Priority color
    let priorityColor = "green";
    if(p.priority === 1) priorityColor = "red";
    else if(p.priority <= 3) priorityColor = "orange";

    const row = `<tr class="${p.status}">
      <td>${p.id}</td>
      <td>${p.name}</td>
      <td>${p.remaining_time}</td>
      <td style="color:${priorityColor}; font-weight:600;">${p.priority}</td>
      <td>${p.status}</td>
      <td>
        <div class="progress">
          <div class="progress-bar" style="width:${progress}%"></div>
        </div>
      </td>
    </tr>`;
    tbody.insertAdjacentHTML('beforeend', row);
  });

  const t = document.getElementById('treatingArea');
  t.textContent = data.treating ? `${data.treating.name} (${data.treating.remaining_time} min left)` : 'No patient being treated';
}

function updateLineChart(data) {
    const now = new Date();
    const timeLabel = now.getHours() + ":" + now.getMinutes() + ":" + now.getSeconds();

    // Number of waiting patients (waiting + paused)
    const waitingCount = data.patients.filter(p => p.status === "waiting" || p.status === "paused").length;

    // Push new data
    lineChartLabels.push(timeLabel);
    lineChartData.push(waitingCount);

    // Keep only last 20 points to avoid clutter
    if(lineChartLabels.length > 20){
        lineChartLabels.shift();
        lineChartData.shift();
    }

    if(lineChart){
        lineChart.data.labels = lineChartLabels;
        lineChart.data.datasets[0].data = lineChartData;
        lineChart.update();
    } else {
        const ctx = document.getElementById('lineChart').getContext('2d');
        lineChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: lineChartLabels,
                datasets: [{
                    label: 'Waiting Patients',
                    data: lineChartData,
                    borderColor: '#007bff',
                    backgroundColor: 'rgba(0,123,255,0.2)',
                    fill: true,
                    tension: 0.3
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: { display: true },
                    title: {
                        display: true,
                        text: 'Number of Waiting Patients Over Time'
                    }
                },
                scales: {
                    y: { beginAtZero: true, stepSize: 1 },
                    x: { ticks: { maxRotation: 90, minRotation: 45 } }
                }
            }
        });
    }
}

// Add patient via form
addForm.addEventListener('submit', async (e)=>{
  e.preventDefault();
  const name = nameField.value.trim();
  const burst = parseInt(burstField.value);
  const priority = parseInt(priorityField.value);
  if(!name) return alert('Enter name');

  await fetch('/api/add', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body: JSON.stringify({name, burst_time:burst, priority, arrival_time:0})
  });

  nameField.value='';
  fetchStatus();
});

// Start / Stop worker
document.getElementById('btnStart').onclick = ()=>fetch('/api/start',{method:'POST'});
document.getElementById('btnStop').onclick = ()=>fetch('/api/stop',{method:'POST'});
document.getElementById('btnReset').onclick = async ()=>{
    if(!confirm("Are you sure you want to delete all patients?")) return;
    await fetch('/api/reset', {method:'POST'});
    fetchStatus();  // Refresh table after reset
};


// Poll every second
window.onload = ()=>{
  fetchStatus();
  timer = setInterval(fetchStatus, pollInterval);
};
