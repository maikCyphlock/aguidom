// Todo funciona sin este archivo; solo ahorra toques.
document.addEventListener("click", (event) => {
  if (event.target.closest("[data-back]")) history.back();
  const step = event.target.closest("[data-step]");
  if (step) {
    const input = step.parentElement.querySelector("input");
    if (step.dataset.step > 0) input.stepUp();
    else input.stepDown();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
});

document.addEventListener("input", (event) => {
  const { target } = event;
  if (target.matches("[data-filter]")) {
    const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const row of document.querySelectorAll(".list .row")) row.hidden = !plain(row.textContent).includes(plain(target.value));
  }
  const price = document.querySelector("[data-price]");
  if (price && target.name === "quantity") {
    const total = (price.dataset.price * (Number(target.value) || 0)) / 100;
    price.textContent = price.dataset.symbol + total.toLocaleString("es-VE", { minimumFractionDigits: total % 1 ? 2 : 0 });
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-submit]")) event.target.form.requestSubmit();
});
