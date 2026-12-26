# Voice

How a call becomes a booking, and why nothing is booked that the caller did not accept. The code is in [`packages/voice`](../packages/voice), and the agent that uses it is [the receptionist](../agents/receptionist/README.md).

How to put it on the phone of a business: [the phone of a business](phone.md). The platform (Retell or Vapi) has the audio, the turns and the phone line. Here is what the business decides: what the caller may do, what is really done, and what is written down. There is a simulator, and an adapter for [each of the two](#retell-and-vapi) that has not talked to the real service yet.

## Two ways to connect a model

| | The model of the platform | Our engine as the model |
|---|---|---|
| Who writes the words | The platform | [`agent-engine`](agent-engine.md) |
| What reaches us | A request for each tool | Each turn of the caller |
| Actions | Checked before they happen | Checked before they happen |
| Words | Checked after the call: what nothing supports is a warning in the record | Checked before they are said |
| Who uses it here | `VoiceGateway`, the simulator and the demo | The evals |

Both use the same tools, the same approvals and the same record of actions.

## A request in a call

1. The platform says that the model wants a tool. The signature is checked first.
2. The same request again, at once or later, gets the same answer. Nothing runs twice, also with two servers.
3. If what the caller just said is an emergency, the answer is fixed by code: call 911, and the call goes to who is on duty.
4. A tool that changes something does not run. The code writes the question with everything that will happen, to be read aloud, and stores the exact input.
5. When the model says that they accepted, the code looks in the transcript: that the whole question was heard, and that the answer after it is a yes to that. If not, the question is read again.
6. After 2.5 seconds without a result, the caller is asked to wait, and the result is given later. Nothing is said to be done before it is.

Each answer has two parts: `speech`, already written as a person says it, and `data`, with the exact values that the model needs for its next request.

## Things written to be heard

[`speech.ts`](../packages/voice/src/speech.ts) says dates, hours, money, phones and emails in English and Spanish. [`when.ts`](../packages/voice/src/when.ts) reads them: "next Friday at two" becomes a day, and if it is not clear, it says what is missing. The model never works out a date.

| Written | Said |
|---|---|
| 2026-07-24 14:00 | Friday, July twenty-fourth, at two in the afternoon |
| 5125550142 | five one two, five five five, zero one four two |

## After the call

The record is written by code from the actions that ran, and not from what the model says that happened: the result, the summary, what was done, what is left, and what the agent said without support. It is saved as a conversation, so it appears in the inbox and is [deleted with the person](data-model.md#deleting-data), and it reaches the CRM once.

| What happens | What is done |
|---|---|
| The call is cut before the yes | Nothing is booked, and the record says what they wanted |
| It is cut after the yes | It is booked once, and the record asks to tell them |
| The end arrives before the last request | A yes that was already said counts, and the record is written again |
| The end arrives twice | There is one record and one lead |
| The CRM does not answer | The platform is asked to send the end again |

## The simulator

`@ai-agents/voice/testing` plays a script with a caller. It has times, silences and interruptions, and it can hear something else than what was said: `heardAs`. What an interruption cuts is not in the transcript, as if the caller had not heard it. It has no audio: it does not prove how a voice sounds nor how well a platform hears.

```bash
npm run demo:receptionist
```

## Retell and Vapi

[`RetellVoice`](../packages/voice/src/platforms/retell.ts) and [`VapiVoice`](../packages/voice/src/platforms/vapi.ts) pass the same [contract](../packages/voice/src/testing/platform-contract.ts) as the fake platform. Their requests are built by hand ([Retell](../packages/voice/src/testing/fake-retell.ts), [Vapi](../packages/voice/test/fixtures/vapi.ts)), from the official packages and from what could be read of the documentation.

| | Retell | Vapi |
|---|---|---|
| Signature | `X-Retell-Signature`, HMAC-SHA256 of the body and the date | HMAC-SHA256 of the date and the body, or the older shared secret (to confirm) |
| An old date | Refused after 5 minutes | Refused after 5 minutes |
| Passing a call | One transfer tool for each person, with the number fixed | A transfer tool with the list of numbers |
| The model picks a number that is not in the list | It cannot | It cannot |

```bash
npm run voice:export -- --platform retell   # or vapi
```

It writes the configuration of the Bright Home receptionist: instructions, greeting, tools and the people that a call can be passed to. [Tests](../agents/receptionist/test/voice-config.test.ts). For a business of yours, `npm run phone -- create` makes the assistant in Retell from [its file](phone.md#the-file).

Check these with a real account before a customer calls, because the documentation that could be read does not settle them:

- That each request of a tool brings the transcript ([Retell says so](https://docs.retellai.com/build/single-multi-prompt/custom-function), Vapi does not say it), and that it has only what was heard after an interruption. Without the transcript the code cannot check a yes, so it books nothing.
- That Retell names each request, or sends the same body when it tries again.
- That the tool that Vapi adds to hang up does not take the name of the receptionist's `end_call`.

## How to add a platform

Write a [`VoicePlatform`](../packages/contracts/src/voice.ts): it verifies, turns its webhooks into three events, and gives back the answers in its format. Then run `voicePlatformContract` against it.

## What is not done

- A call with the real Retell or Vapi.
- The daily budget does not count the minutes of a call. The [limit of the month](phone.md#what-a-call-leaves) does.
- Calls that go out. [Why](decisions/README.md).
- The model of the platform can say something false before anybody checks it. The record warns afterwards.
- An emergency is seen by the code when a tool is asked for. If the model of the platform answers alone, it is not seen.
