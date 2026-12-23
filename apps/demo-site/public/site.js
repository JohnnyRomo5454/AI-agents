// The buttons of the page that open the chat, some of them with a question.
for (const button of document.querySelectorAll("[data-ask]")) {
  button.addEventListener("click", () => {
    const question = button.getAttribute("data-ask");
    if (question === "") window.aiAgentsWidget?.open();
    else window.aiAgentsWidget?.ask(question);
  });
}
