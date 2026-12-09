// A small fake SaaS app ("Acme CRM") used to record realistic demo guides.
export const DEMO_PAGES = {
  "/": `<!doctype html><html><head><title>Contacts | Acme CRM</title><style>
  *{box-sizing:border-box} body{margin:0;font:14px/1.5 system-ui,sans-serif;color:#1f2937;background:#f5f6fa;display:flex;height:100vh}
  aside{width:220px;background:#111827;color:#cbd5e1;padding:20px 14px;display:flex;flex-direction:column;gap:4px}
  aside b{color:#fff;font-size:17px;margin:0 8px 18px} aside a{color:inherit;text-decoration:none;padding:9px 10px;border-radius:8px}
  aside a.on{background:#1f2937;color:#fff} main{flex:1;padding:28px 36px;overflow:auto}
  header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px} h1{margin:0;font-size:24px}
  button{font:inherit;border-radius:8px;padding:9px 16px;border:1px solid #d1d5db;background:#fff;cursor:pointer}
  .primary{background:#4f46e5;color:#fff;border-color:#4f46e5;font-weight:600}
  table{width:100%;background:#fff;border-radius:12px;border-collapse:collapse;box-shadow:0 1px 2px #0001}
  td,th{padding:12px 16px;border-bottom:1px solid #eef0f4;text-align:left} th{color:#6b7280;font-weight:500;font-size:13px}
  .modal{display:none;position:fixed;inset:0;background:#0006;align-items:center;justify-content:center}
  .modal.open{display:flex} .card{background:#fff;border-radius:14px;padding:24px;width:420px;display:grid;gap:12px}
  label{display:grid;gap:4px;font-size:13px;color:#4b5563} input,select{font:inherit;padding:9px 10px;border:1px solid #d1d5db;border-radius:8px}
  .row{display:flex;gap:8px;justify-content:flex-end}
  </style></head><body>
  <aside><b>Acme CRM</b><a href="#">Dashboard</a><a class="on" href="/">Contacts</a><a href="#">Deals</a><a href="/settings">Settings</a></aside>
  <main><header><h1>Contacts</h1><button class="primary" id="new" onclick="document.querySelector('.modal').classList.add('open')">New contact</button></header>
  <table><tr><th>Name</th><th>Company</th><th>Stage</th></tr>
  <tr><td>Sara Khan</td><td>Northwind</td><td>Lead</td></tr><tr><td>Tom Reed</td><td>Globex</td><td>Customer</td></tr>
  <tr><td>Ana Ruiz</td><td>Initech</td><td>Prospect</td></tr></table></main>
  <div class="modal"><form class="card" onsubmit="event.preventDefault();this.parentElement.classList.remove('open')">
    <h2 style="margin:0">New contact</h2>
    <label>Full name <input id="name"></label><label>Work email <input id="email" type="email"></label>
    <label>Stage <select id="stage"><option>Lead</option><option>Prospect</option><option>Customer</option></select></label>
    <div class="row"><button type="button">Cancel</button><button class="primary" id="save">Save contact</button></div>
  </form></div></body></html>`,
};
