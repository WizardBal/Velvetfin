document.body.innerHTML = '<div>unsafe</div>';
setInterval(() => document.body.remove(), 1000);
