# Proposals

[En español](propuestas.es.md)

Change what is between `<…>`. The first line must show that you read the job post. Do not promise results, and do not say you have done it for a client: you have demos.

## 1. Support chat

```text
Hi <name>,

You want <their words>. The risk with a chat is that it answers confidently and wrong.

Mine answers from your documents, shows where each answer comes from, stops a price that is not in them, and hands over to a person when it does not know. You can run my demo with an invented company:
Try it in your browser (a simulation with fixed rules): https://johnnyromo5454.github.io/agents/
https://github.com/JohnnyRomo5454/AI-agents (npm run demo:support)

It is my own demo, tested with a fake AI model. The first step on your project is running your real questions against the real model, before any customer sees it.

Which 10 questions do your customers ask most, and where are the answers written today?

Johnny
```

## 2. WhatsApp

```text
Hi <name>,

For <business> on WhatsApp: the assistant answers from your own information, asks before doing anything, and hands the chat to your team when it should. Outside WhatsApp's 24-hour window it does not write freely: it leaves the message for a person.

Try it in your browser (a simulation with fixed rules): https://johnnyromo5454.github.io/agents/
Demo with invented data: https://github.com/JohnnyRomo5454/AI-agents (npm run demo:channels, with a stand-in for WhatsApp)

You will need a WhatsApp Business account verified by Meta, and your customers' opt-in. I have not connected it to a real number yet, so the first week is for that.

What should it do on its own, and what must always go to a person?

Johnny
```

## 3. Phone receptionist

```text
Hi <name>,

Missed calls are lost jobs. My receptionist says it is an AI, books in your calendar, reads everything back before booking, and passes emergencies to whoever is on duty.

Try it in your browser (a simulation with fixed rules): https://johnnyromo5454.github.io/agents/
You can see and hear it on simulated calls: https://github.com/JohnnyRomo5454/AI-agents (npm run demo:receptionist)

To be clear: it has not taken a real call yet. Connecting it to a phone platform is part of the project, and we test with your team calling it before any customer does.

How many calls do you miss in a week, and which calendar do you use?

Johnny
```

## 4. Documents

```text
Hi <name>,

For <their documents>: I would read each one, check the numbers with rules in code, and hold anything doubtful for a person, with the reason. Nothing is approved silently: on 40 invented test documents, none passed with a wrong value.

Try it in your browser (a simulation with fixed rules): https://johnnyromo5454.github.io/agents/
Demo: https://github.com/JohnnyRomo5454/AI-agents (npm run demo:documents)

Those 40 are invented and were read by a fake model. Before quoting accuracy I want to run 30 of your documents, with anything private removed.

How many do you process a month, and where must the data end up?

Johnny
```

## 5. Rescue a bot that makes things up

```text
Hi <name>,

A bot that invents prices or policies usually has two problems: it is allowed to answer from memory, and nothing checks what it says before the customer reads it.

I can start with a small audit: 32 written attacks in English and Spanish, plus your real questions, against your bot. You get what it answered, what is wrong and how to fix it, and you decide what comes next.

Can you give me access to a test version of the bot and the documents it should answer from?

Johnny
```
