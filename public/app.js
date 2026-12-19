/* Gift Market Mini App. The Telegram SDK is loaded before this deferred script. */
(function bootTelegram(){
  try{
    const webApp=window.Telegram&&window.Telegram.WebApp;
    if(webApp){webApp.ready();try{webApp.expand();}catch(_){}try{webApp.setHeaderColor("#090d18");webApp.setBackgroundColor("#090d18");}catch(_){}}
  }catch(error){console.warn("Telegram WebApp initialization:",error);}
})();
(function startupSplash(){
  const splash=document.getElementById("brandLoader");
  const hide=()=>{if(splash)splash.style.display="none";};
  window.setTimeout(hide,2100);
  window.addEventListener("error",()=>window.setTimeout(hide,150),{once:true});
  window.addEventListener("unhandledrejection",()=>window.setTimeout(hide,150),{once:true});
})();

    const grid = document.getElementById("giftGrid");
    const overlay = document.getElementById("overlay");
    const art = document.getElementById("selectedArt");
    const notice = document.getElementById("paymentNotice");
    let gifts = [];
    let selected = null;
    let activeFilter = "all";
    let recipientUsername = "";
    let cart = [];
    const premiumPlans = [
      { id: "premium-3", months: 3, priceRub: 1590, theme: "white", label: "3 месяца" },
      { id: "premium-6", months: 6, priceRub: 2100, theme: "gradient", label: "6 месяцев" },
      { id: "premium-12", months: 12, priceRub: 3390, theme: "gold", label: "12 месяцев" }
    ];
    const officialGiftNames = {
      "5170145012310081615":"Сердечко",
      "5170233102089322756":"Мишка",
      "5170250947678437525":"Подарок",
      "5168103777563050263":"Роза",
      "5170144170496491616":"Торт",
      "5170314324215857265":"Букет цветов",
      "5170564780938756245":"Ракета",
      "6028601630662853006":"Шампанское",
      "5168043875654172773":"Кубок",
      "5170690322832818290":"Бриллиантовое кольцо",
      "5170521118301225164":"Самоцвет"
    };

    function escapeHtml(value) {
      return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    }
    function visibleGifts() {
      if (activeFilter === "cheap") return gifts.filter(g => Number(g.stars) < 50);
      if (activeFilter === "premium") return gifts.filter(g => Number(g.stars) >= 50);
      return gifts;
    }
    function artMarkup(gift) {
      // Use the shop's own lightweight emoji animation; never load Telegram TGS/WebM stickers.
      return '<span class="emoji">' + escapeHtml(gift.emoji || "🎁") + '</span>';
    }
    function hydrateArt() {
      // Compatibility hook for existing render calls; no external animation assets are loaded.
    }
    function giftQuantity(gift) {
      const key = "gift:" + (gift.id ?? gift.title ?? gift.name);
      return cart.find(row => row.key === key)?.quantity || 0;
    }
    function render() {
      const items = visibleGifts();
      document.getElementById("catalogCount").textContent = items.length + " шт.";
      if (!items.length) {
        grid.innerHTML = '<div class="state" style="grid-column:1/-1">В этой категории пока нет подарков.</div>';
        return;
      }
      grid.innerHTML = items.map((gift, index) => `
        <article class="gift-card">
          <div class="gift-art">${artMarkup(gift)}</div>
          <span class="gift-name">${escapeHtml(gift.title || gift.name || "Подарок")}</span>
          <span class="gift-bottom"><span class="price"><span class="star">★</span> ${Number(gift.stars).toLocaleString("ru-RU")} ⭐</span></span>
          <button class="add-cart" data-gift-index="${gifts.indexOf(gift)}">${giftQuantity(gift) >= 30 ? 'Лимит <small>30</small>' : '＋ Добавить <small>' + giftQuantity(gift) + '</small>'}</button>
        </article>`).join("");
      hydrateArt(grid);
      grid.querySelectorAll("[data-gift-index]").forEach(button => button.addEventListener("click", () => {
        const gift = gifts[Number(button.dataset.giftIndex)];
        addToCart({ ...gift, type:"gift", title:gift.title || gift.name || "Подарок" }, button);
      }));
    }
    function premiumStar(theme) {
      const fills = { white: "#ffffff", gradient: "url(#premiumGradient)", gold: "url(#goldGradient)" };
      const stroke = theme === "white" ? "#aebbd0" : "none";
      return '<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="premiumGradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#65d9ff"/><stop offset=".48" stop-color="#8a7cff"/><stop offset="1" stop-color="#ed77d8"/></linearGradient><linearGradient id="goldGradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0a8"/><stop offset=".48" stop-color="#e6b84f"/><stop offset="1" stop-color="#a96b19"/></linearGradient></defs><path d="M50 7 61 36 92 39 68 59 75 90 50 73 25 90 32 59 8 39 39 36Z" fill="' + fills[theme] + '" stroke="' + stroke + '" stroke-width="2.5" stroke-linejoin="round"/>' + (theme === "white" ? '<path d="M50 73 75 90 68 59" fill="#e8eef8"/>' : '') + '<path d="M76 17 82 25 91 27 84 33 85 42 77 37 69 41 72 32 66 25 75 25Z" fill="' + (theme === "gold" ? "#fff3c4" : "#ffffff") + '" opacity=".9"/></svg>';
    }
    function renderPremium() {
      const root = document.getElementById("premiumGrid");
      root.innerHTML = premiumPlans.map(plan => {
        const quantity = cart.find(row => row.key === "premium:" + plan.id)?.quantity || 0;
        return '<article class="premium-card"><div class="premium-symbol">' + premiumStar(plan.theme) + '</div><div class="premium-months">' + plan.label + '</div><div class="premium-cost">' + plan.priceRub.toLocaleString("ru-RU") + ' ₽</div><button class="add-cart" data-plan="' + plan.id + '">＋ <small>' + quantity + '</small></button></article>';
      }).join("");
      root.querySelectorAll("[data-plan]").forEach(button => button.addEventListener("click", () => {
        const plan = premiumPlans.find(item => item.id === button.dataset.plan);
        addToCart({ ...plan, type:"premium", title:"Telegram Premium · " + plan.label, priceRub:plan.priceRub }, button);
      }));
    }
    function openGift(gift) {
      addToCart({ ...gift, type:"gift", title:gift.title || gift.name || "Подарок" });
    }
    function itemPriceRub(item) {
      return item.type === "premium" ? Number(item.priceRub) : Number(item.stars) * 48 / 15;
    }
    function formatRub(value) {
      return value.toLocaleString("ru-RU", {minimumFractionDigits:2, maximumFractionDigits:2}) + " ₽";
    }
    function addToCart(item, button) {
      const key = item.type + ":" + (item.id ?? item.months ?? item.title);
      const existing = cart.find(row => row.key === key);
      if (existing && item.type === "gift" && existing.quantity >= 30) {
        const cartNotice = document.getElementById("cartNotice");
        cartNotice.textContent = "Одного вида подарка можно добавить не более 30 штук.";
        cartNotice.classList.add("show");
        if (button) { button.innerHTML = "Лимит <small>30</small>"; button.title = "Максимум 30 подарков одного вида"; }
        return;
      }
      if (existing) existing.quantity += 1;
      else cart.push({ ...item, key, quantity:1 });
      renderCart();
      updateAddButtonCounts();
      if (button) button.classList.add("added");
      const telegramApp = window.Telegram && window.Telegram.WebApp;
      if (telegramApp && telegramApp.HapticFeedback) telegramApp.HapticFeedback.impactOccurred("light");
    }
    function updateAddButtonCounts() {
      grid.querySelectorAll("[data-gift-index]").forEach(button => {
        const gift = gifts[Number(button.dataset.giftIndex)];
        if (gift) button.innerHTML = giftQuantity(gift) >= 30 ? "Лимит <small>30</small>" : "＋ Добавить <small>" + giftQuantity(gift) + "</small>";
      });
      document.querySelectorAll("[data-plan]").forEach(button => {
        const row = cart.find(item => item.key === "premium:" + button.dataset.plan);
        button.innerHTML = "＋ Добавить <small>" + (row?.quantity || 0) + "</small>";
      });
    }
    function renderCart() {
      const count = cart.reduce((sum,row) => sum + row.quantity, 0);
      document.getElementById("cartCount").textContent = count;
      const list = document.getElementById("cartList");
      if (!cart.length) list.innerHTML = '<div class="cart-empty">Корзина пока пуста.<br>Добавьте понравившиеся товары из каталога.</div>';
      else list.innerHTML = cart.map(row => '<div class="cart-row"><div class="cart-row-art">' + (row.type === "premium" ? "⭐" : escapeHtml(row.emoji || "🎁")) + '</div><div class="cart-row-info"><div class="cart-row-name">' + escapeHtml(row.title) + (row.quantity > 1 ? ' × ' + row.quantity : '') + '</div><div class="cart-row-price">' + (row.type === "premium" ? formatRub(row.priceRub) : Number(row.stars).toLocaleString("ru-RU") + ' ⭐ · ' + formatRub(itemPriceRub(row))) + '</div></div><button class="remove-cart" data-remove="' + escapeHtml(row.key) + '">Убрать</button></div>').join("");
      const total = cart.reduce((sum,row) => sum + itemPriceRub(row) * row.quantity, 0);
      document.getElementById("cartTotal").textContent = formatRub(total);
      list.querySelectorAll("[data-remove]").forEach(btn => btn.addEventListener("click", () => {
        cart = cart.filter(row => row.key !== btn.dataset.remove);
        renderCart();
        updateAddButtonCounts();
      }));
    }
    function getTelegramInitData(){try{return String(window.Telegram?.WebApp?.initData||"");}catch(_){return "";}}
    const bonusOverlay = document.getElementById("bonusOverlay");
    let referralCode = "";
    function createClientId() {
      try {
        if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID().replace(/-/g, "");
        if (window.crypto && typeof window.crypto.getRandomValues === "function") return Array.from(window.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
      } catch (_) {}
      return "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
    }
    let clientId = "";
    try { clientId = localStorage.getItem("giftMarketClientId") || ""; } catch (_) {}
    if (!/^[a-f0-9-]{32,40}$/i.test(clientId)) {
      clientId = createClientId();
      try { localStorage.setItem("giftMarketClientId", clientId); } catch (_) {}
    }
    async function loadReferralInfo() {
      try {
        const response = await fetch("/api/referral", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({clientId})});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось загрузить реферальный промокод.");
        referralCode = data.code;
        const count = Number(data.count || 0);
        document.getElementById("bonusProgressText").textContent = count + " / 50";
        document.getElementById("bonusProgressFill").style.width = Math.min(100,count/50*100) + "%";
        document.getElementById("bonusCountText").textContent = data.eligible ? "🎉 Цель достигнута! Тебе доступна награда." : "Осталось пригласить " + (50-count) + " друзей.";
        document.getElementById("bonusStatus").textContent = "";
      } catch(error) {
        document.getElementById("bonusProgressText").textContent = "— / 50";
        document.getElementById("bonusStatus").textContent = error.message;
      }
    }
    document.getElementById("openBonus").addEventListener("click", () => {
      bonusOverlay.classList.add("show");
      document.getElementById("bonusStatus").textContent = "";
      document.getElementById("bonusLink").classList.remove("show");
      document.getElementById("bonusProgressFill").style.width = "0%";
      document.getElementById("bonusProgressText").textContent = "Загрузка…";
      loadReferralInfo();
    });
    document.getElementById("closeBonus").addEventListener("click", () => bonusOverlay.classList.remove("show"));
    bonusOverlay.addEventListener("click", event => { if(event.target===bonusOverlay) bonusOverlay.classList.remove("show"); });
    document.getElementById("myReferralLink").addEventListener("click", async () => {
      const status=document.getElementById("bonusStatus"), box=document.getElementById("bonusLink");
      if(!referralCode) await loadReferralInfo();
      if(!referralCode) return;
      box.textContent=referralCode;
      box.classList.add("show");
      try { await navigator.clipboard.writeText(referralCode); status.textContent="Промокод скопирован! Отправляй его друзьям."; }
      catch(_) { status.textContent="Твой индивидуальный промокод показан выше."; }
    });
    document.getElementById("activateReferralCode").addEventListener("click", async () => {
      const status=document.getElementById("activateReferralStatus");
      const code=document.getElementById("referralCodeInput").value.trim().toUpperCase();
      status.textContent="Проверяем промокод…";
      try {
        const response=await fetch("/api/referral/activate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({clientId,code})});
        const data=await response.json();
        if(!response.ok) throw new Error(data.error || "Не удалось активировать промокод.");
        status.textContent="✅ "+data.message;
        document.getElementById("referralCodeInput").value="";
      } catch(error) { status.textContent=error.message; }
    });

    const purchasesOverlay = document.getElementById("purchasesOverlay");
    document.getElementById("openPurchases").addEventListener("click", async () => {
      purchasesOverlay.classList.add("show");
      const list = document.getElementById("purchasesList"), status = document.getElementById("purchasesStatus");
      list.innerHTML = "";
      status.textContent = "Загружаем покупки…";
      try {
        const response = await fetch("/api/purchases?clientId=" + encodeURIComponent(clientId));
        const data = await response.json();
        const rows = data.purchases || [];
        status.textContent = rows.length ? "Всего заказов: " + rows.length : "Покупок пока нет.";
        list.innerHTML = rows.map(order => {
          const status = order.status || "Ожидание";
          return '<div class="cart-row"><div class="cart-row-art">🎁</div><div class="cart-row-info"><div class="cart-row-name">' + order.items.map(item => escapeHtml(item.title) + (item.quantity > 1 ? " × " + item.quantity : "")).join(", ") + '</div><div class="cart-row-price">Получатель: ' + escapeHtml(order.recipientUsername || "не указан") + '</div><div class="cart-row-price">' + Number(order.totalRub).toLocaleString("ru-RU") + ' ₽ · ' + new Date(order.createdAt).toLocaleString("ru-RU") + '</div><div class="cart-row-price">Статус: <b>' + escapeHtml(status) + '</b></div></div></div>';
        }).join("");
      } catch (error) { status.textContent = error.message; }
    });
    document.getElementById("closePurchases").addEventListener("click", () => purchasesOverlay.classList.remove("show"));
    purchasesOverlay.addEventListener("click", event => { if (event.target === purchasesOverlay) purchasesOverlay.classList.remove("show"); });

    const cartOverlay = document.getElementById("cartOverlay");
    document.getElementById("openCart").addEventListener("click", () => {
      renderCart();
      document.getElementById("cartNotice").classList.remove("show");
      cartOverlay.classList.add("show");
    });
    document.getElementById("closeCart").addEventListener("click", () => cartOverlay.classList.remove("show"));
    cartOverlay.addEventListener("click", event => { if (event.target === cartOverlay) cartOverlay.classList.remove("show"); });
    const confirmOverlay = document.getElementById("checkoutConfirmOverlay");
    const paymentOverlay = document.getElementById("paymentOverlay");
    const resultOverlay = document.getElementById("checkoutResultOverlay");
    let paymentDeadline = 0, paymentTicker = null, checkoutTotal = 0;
    function totalCartRub() { return cart.reduce((sum,row) => sum + itemPriceRub(row) * row.quantity, 0); }
    function stopPaymentTimer() { if (paymentTicker) clearInterval(paymentTicker); paymentTicker = null; }
    function updatePaymentTimer() {
      const left = Math.max(0, Math.ceil((paymentDeadline - Date.now()) / 1000));
      document.getElementById("paymentTimer").textContent = String(Math.floor(left/60)).padStart(2,"0") + ":" + String(left%60).padStart(2,"0");
      const expired = left <= 0;
      document.getElementById("paymentDone").disabled = expired;
      document.getElementById("paymentDone").style.opacity = expired ? ".45" : "1";
      document.getElementById("paymentExpired").classList.toggle("show", expired);
      if (expired) stopPaymentTimer();
    }
    document.getElementById("cartPay").addEventListener("click", () => {
      const total = totalCartRub(), cartNotice = document.getElementById("cartNotice");
      if (!cart.length) cartNotice.textContent = "Сначала добавьте товары в корзину.";
      else if (total < 200) cartNotice.textContent = "Минимальная сумма заказа — 200 ₽. Добавьте товаров ещё на " + formatRub(200-total) + ".";
      else {
        cartNotice.classList.remove("show");
        checkoutTotal = total;
        document.getElementById("confirmTotal").textContent = formatRub(total);
        cartOverlay.classList.remove("show");
        confirmOverlay.classList.add("show");
        return;
      }
      cartNotice.classList.add("show");
    });
    function showCheckoutResult(cancelled) {
      stopPaymentTimer();
      paymentOverlay.classList.remove("show");
      confirmOverlay.classList.remove("show");
      resultOverlay.classList.add("show");
      document.getElementById("resultIcon").textContent = cancelled ? "×" : "✓";
      document.getElementById("resultTitle").textContent = cancelled ? "Покупка отменена" : "Покупки проходят проверку";
      document.getElementById("resultText").textContent = cancelled ? "Ваши покупки отменены." : "Ваши покупки проходят проверку, обычно это занимает до 30 минут, пожалуйста ожидайте.";
      if (!cancelled) {
        cart = [];
        renderCart();
        updateAddButtonCounts();
      }
    }
    document.getElementById("confirmCheckout").addEventListener("click", () => {
      if (!cart.length || checkoutTotal < 200) return;
      const rawUsername = document.getElementById("checkoutRecipientUsername").value.trim().replace(/^@+/, "");
      const recipientNotice = document.getElementById("checkoutRecipientNotice");
      if (!/^[A-Za-z0-9_]{5,32}$/.test(rawUsername)) {
        recipientNotice.textContent = "Введи корректный Telegram username: от 5 до 32 символов.";
        recipientNotice.classList.add("show");
        return;
      }
      recipientUsername = "@" + rawUsername;
      recipientNotice.classList.remove("show");
      document.getElementById("paymentTotal").textContent = formatRub(checkoutTotal);
      confirmOverlay.classList.remove("show");
      paymentOverlay.classList.add("show");
      paymentDeadline = Date.now() + 15*60*1000;
      updatePaymentTimer();
      paymentTicker = setInterval(updatePaymentTimer,1000);
    });
    document.getElementById("closeCheckoutConfirm").addEventListener("click", () => { confirmOverlay.classList.remove("show"); cartOverlay.classList.add("show"); });
    document.getElementById("backToCart").addEventListener("click", () => { confirmOverlay.classList.remove("show"); cartOverlay.classList.add("show"); });
    document.getElementById("copyCardNumber").addEventListener("click", async () => {
      const cardNumber = document.getElementById("paymentCardNumber").textContent.replace(/\\s+/g, "");
      const button = document.getElementById("copyCardNumber");
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(cardNumber);
        } else {
          const field = document.createElement("textarea");
          field.value = cardNumber;
          field.setAttribute("readonly", "");
          field.style.position = "fixed";
          field.style.opacity = "0";
          document.body.appendChild(field);
          field.select();
          const copied = document.execCommand("copy");
          field.remove();
          if (!copied) throw new Error("copy failed");
        }
        button.textContent = "✓ Номер карты скопирован";
      } catch (_) {
        button.textContent = "Не удалось скопировать — удерживай номер";
      }
      setTimeout(() => { button.textContent = "📋 Скопировать номер карты"; }, 2200);
    });
    document.getElementById("closePayment").addEventListener("click", () => showCheckoutResult(true));
    document.getElementById("cancelPayment").addEventListener("click", () => showCheckoutResult(true));
    document.getElementById("paymentDone").addEventListener("click", async () => {
      if (Date.now() >= paymentDeadline) return updatePaymentTimer();
      try {
        const response = await fetch("/api/purchases", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
          clientId,
          recipientUsername,
          initData: getTelegramInitData(),
          items:cart.map(row => ({id:row.id || row.months,type:row.type,title:row.title,quantity:row.quantity,stars:row.stars||0,months:row.months||0,priceRub:itemPriceRub(row)}))
        })});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось сохранить покупку.");
        showCheckoutResult(false);
        if (data.adminNotified === false) {
          document.getElementById("resultText").textContent =
            "Заявка сохранена, но уведомление администратору не доставлено. Напишите администратору, чтобы он проверил оплату.";
        } else {
          document.getElementById("resultText").textContent =
            "Заявка отправлена администратору. Оплата будет проверена вручную перед подтверждением заказа.";
        }
      } catch (error) {
        showCheckoutResult(true);
        document.getElementById("resultText").textContent = error.message;
      }
    });
    document.getElementById("resultOkay").addEventListener("click", () => {
      resultOverlay.classList.remove("show");
      cartOverlay.classList.remove("show");
      confirmOverlay.classList.remove("show");
      paymentOverlay.classList.remove("show");
      window.scrollTo({top:0,behavior:"smooth"});
    });
    [confirmOverlay,paymentOverlay,resultOverlay].forEach(el => el.addEventListener("click", e => {
      if (e.target === el && el === confirmOverlay) { el.classList.remove("show"); cartOverlay.classList.add("show"); }
    }));
    function openSelection(item) {
      selected = item;
      recipientUsername = "";
      document.getElementById("recipientUsername").value = "";
      document.getElementById("recipientStep").style.display = "block";
      document.getElementById("paymentActions").classList.remove("show");
      document.getElementById("modalName").textContent = item.title;
      document.getElementById("modalPrice").textContent = item.type === "premium" ? Number(item.priceRub).toLocaleString("ru-RU") + " ₽" : Number(item.stars).toLocaleString("ru-RU") + " ⭐";
      if (item.type === "premium") art.innerHTML = premiumStar(item.theme);
      else { art.innerHTML = artMarkup(item, true); hydrateArt(art); }
      notice.classList.remove("show");
      notice.textContent = "";
      overlay.classList.add("show");
      setTimeout(() => document.getElementById("recipientUsername").focus(), 180);
    }
    document.getElementById("continueToPayment").addEventListener("click", () => {
      if (!selected) return;
      const raw = document.getElementById("recipientUsername").value.trim();
      const username = raw.replace(/^@+/, "");
      if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) {
        notice.textContent = "Введите корректный Telegram username: от 5 до 32 символов, латинские буквы, цифры и подчёркивание.";
        notice.classList.add("show");
        return;
      }
      recipientUsername = "@" + username;
      document.getElementById("recipientStep").style.display = "none";
      document.getElementById("paymentActions").classList.add("show");
      notice.textContent = "Получатель: " + recipientUsername + ". Выберите способ оплаты.";
      notice.classList.add("show");
    });
    function closeGift() { overlay.classList.remove("show"); selected = null; recipientUsername = ""; }
    document.getElementById("closeModal").addEventListener("click", closeGift);
    overlay.addEventListener("click", event => { if (event.target === overlay) closeGift(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") closeGift(); });
    document.getElementById("sbpButton").addEventListener("click", () => {
      if (!selected) return;
      notice.textContent = "Заказ: " + selected.title + " для " + recipientUsername + ". Оплата по СБП пока не подключена — нужны ключи платёжного провайдера.";
      notice.classList.add("show");
    });
    document.getElementById("starsButton").addEventListener("click", () => {
      if (!selected) return;
      notice.textContent = "Заказ: " + selected.title + " для " + recipientUsername + ". Для реального списания звёзд и отправки подарка нужно подключить серверный платёжный сценарий Telegram.";
      notice.classList.add("show");
    });
    document.querySelectorAll(".filter").forEach(button => button.addEventListener("click", () => {
      activeFilter = button.dataset.filter;
      document.querySelectorAll(".filter").forEach(item => item.classList.toggle("active", item === button));
      render();
    }));

const fallbackGifts=[
 {id:"5170145012310081615",name:"Сердечко",stars:15,emoji:"💝"},
 {id:"5170233102089322756",name:"Мишка",stars:15,emoji:"🧸"},
 {id:"5170250947678437525",name:"Подарок",stars:25,emoji:"🎁"},
 {id:"5168103777563050263",name:"Роза",stars:25,emoji:"🌹"},
 {id:"5170144170496491616",name:"Торт",stars:50,emoji:"🎂"},
 {id:"5170314324215857265",name:"Букет цветов",stars:50,emoji:"💐"},
 {id:"5170564780938756245",name:"Ракета",stars:50,emoji:"🚀"},
 {id:"6028601630662853006",name:"Шампанское",stars:50,emoji:"🥂"},
 {id:"5168043875654172773",name:"Кубок",stars:100,emoji:"🏆"},
 {id:"5170690322832818290",name:"Бриллиантовое кольцо",stars:100,emoji:"💍"},
 {id:"5170521118301225164",name:"Самоцвет",stars:100,emoji:"💎"}
];
    async function loadGifts() {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        let response;
        try { response = await fetch("/api/gifts", { signal: controller.signal, cache: "no-store" }); }
        finally { clearTimeout(timeout); }
        if (!response.ok) throw new Error("catalog error");
        const data = await response.json();
        gifts = (data.gifts || []).map(gift => ({
          ...gift,
          title: officialGiftNames[String(gift.id)] || gift.title || gift.name || "Подарок"
        }));
        if (!gifts.length) throw new Error("empty catalog");
        render();
        if (!data.live) {
          const foot = document.querySelector(".foot");
          foot.textContent = "Показан резервный каталог. Подключите Telegram-бота, чтобы получать актуальный список подарков.";
        }
      } catch (error) {
        gifts = fallbackGifts.map(gift => ({...gift,title:officialGiftNames[String(gift.id)] || gift.name}));
        render();
        const foot = document.querySelector(".foot");
        if (foot) foot.textContent = "Показан резервный каталог. Актуальные цены загрузятся после восстановления связи.";
        console.warn("Gift catalogue fallback:", error);
      }
    }
    function makeSnowflake(layer) {
      const flake = document.createElement("i");
      flake.className = "snowflake";
      const size = 1.5 + Math.random() * 4.5;
      flake.style.setProperty("--left", (Math.random() * 100).toFixed(2) + "%");
      flake.style.setProperty("--size", size.toFixed(1) + "px");
      flake.style.setProperty("--opacity", (0.22 + Math.random() * 0.62).toFixed(2));
      flake.style.setProperty("--blur", (Math.random() * 1.1).toFixed(1) + "px");
      flake.style.setProperty("--duration", (10 + Math.random() * 16).toFixed(2) + "s");
      flake.style.setProperty("--delay", (Math.random() * 3.5).toFixed(2) + "s");
      flake.style.setProperty("--drift", ((Math.random() - .5) * 190).toFixed(1) + "px");
      flake.addEventListener("animationend", () => {
        flake.remove();
        if (layer.isConnected) layer.appendChild(makeSnowflake(layer));
      }, {once:true});
      return flake;
    }
    function createSnowfall() {
      const layer = document.getElementById("snowLayer");
      if (!layer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const count = Math.min(64, Math.max(34, Math.round(window.innerWidth / 6)));
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < count; i++) fragment.appendChild(makeSnowflake(layer));
      layer.appendChild(fragment);
    }

    const supportOverlay=document.getElementById("supportOverlay"),supportUser=window.Telegram?.WebApp?.initDataUnsafe?.user||{},supportList=document.getElementById("supportMessages");
    function getSupportInitData(){try{const wa=window.Telegram?.WebApp;if(wa){wa.ready();return String(wa.initData||"");}}catch(_){}return "";}
    let supportPoll=null,supportAvatar="/api/support/avatar/"+Number(supportUser.id||0);
    function supportEscape(v){return String(v||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
    function supportRender(rows){const who=supportUser.username?"@"+supportUser.username:(supportUser.first_name||"Вы");supportList.innerHTML=rows.map(m=>{const staff=m.from==="support",avatar=staff?'<div class="support-avatar bot-avatar">🤖</div>':'<img class="support-avatar" src="'+supportAvatar+'" onerror="this.style.display=\'none\'">';return '<div class="support-message '+(staff?'from-support':'from-user')+'">'+avatar+'<div class="support-bubble-wrap"><div class="support-author">'+(staff?'Техподдержка 24/7':supportEscape(who))+'</div><div class="support-bubble">'+supportEscape(m.text)+'</div><div class="support-time">'+new Date(m.createdAt).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})+'</div></div></div>';}).join("");supportList.scrollTop=supportList.scrollHeight;}
    async function refreshSupport(){const initData=getSupportInitData();if(!initData){document.getElementById("supportStatus").textContent="Открой приложение через кнопку APP в Telegram, чтобы подключить чат.";return;}try{const r=await fetch("/api/support?initData="+encodeURIComponent(initData),{cache:"no-store"}),d=await r.json();if(!r.ok)throw Error(d.error||"Ошибка загрузки");supportAvatar=d.avatarUrl;supportRender(d.messages||[]);document.getElementById("supportStatus").textContent=d.available?"Чат поддержки доступен. Мы на связи и готовы помочь.":"Чат поддержки пока недоступен. Попробуйте позже.";}catch(e){document.getElementById("supportStatus").textContent=e.message;}}
    document.getElementById("openSupport").addEventListener("click",()=>{supportOverlay.classList.add("show");refreshSupport();if(supportPoll)clearInterval(supportPoll);supportPoll=setInterval(refreshSupport,4000);});
    function closeSupport(){supportOverlay.classList.remove("show");if(supportPoll)clearInterval(supportPoll);supportPoll=null;}
    document.getElementById("closeSupport").addEventListener("click",closeSupport);supportOverlay.addEventListener("click",e=>{if(e.target===supportOverlay)closeSupport();});
    document.getElementById("sendSupport").addEventListener("click",async()=>{const input=document.getElementById("supportInput"),message=input.value.trim(),status=document.getElementById("supportStatus"),btn=document.getElementById("sendSupport");if(!message)return;const initData=getSupportInitData();if(!initData){status.textContent="Открой приложение через кнопку APP в Telegram.";return;}btn.disabled=true;status.textContent="Отправляем…";try{const r=await fetch("/api/support",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({initData,message})}),d=await r.json();if(!r.ok)throw Error(d.error||"Ошибка отправки");input.value="";await refreshSupport();}catch(e){status.textContent=e.message;}finally{btn.disabled=false;}});
    document.getElementById("supportInput").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();document.getElementById("sendSupport").click();}});
    renderPremium();
    loadGifts();
  