# Video scripts

[En español](videos.es.md)

Record the screen at 1920 × 1080, with the voice apart. Say in the first seconds that the company is invented and the AI is simulated. Upload each video and put its address where it says `[VIDEO_LINK]`: the one of the page is in `apps/site/src/links.ts`.

## 1. Website assistant (60 seconds)

Run `npm run demo:support` and open http://localhost:3001.

| Seconds | On the screen | Voice |
|---|---|---|
| 0-8 | The website of Bright Home. The pointer goes to the chat | "This is the website of an invented cleaning company, and its AI assistant, simulated." |
| 8-20 | Type "How much is a deep cleaning?", then "3 bedrooms" | "It answers with the company's prices. When the answer depends on something, it asks." |
| 20-28 | Press the source number: it shows the document, the page and the words | "Every answer shows the document and page it comes from." |
| 28-36 | "Do you clean swimming pools?" | "When the documents do not say it, it says so." |
| 36-48 | "I want a quote for Friday", the details, the button Yes | "It takes a request, and sends nothing without a yes." |
| 48-54 | "Talk to a person" | "And a person takes over in the same chat." |
| 54-60 | The one line that goes on a website | "One line on your site. Tell me what your customers ask." |

## 2. Phone receptionist (60 seconds)

Run `npm run demo:receptionist` and open http://localhost:3002. Turn "Voice on". The whole call lasts over two minutes: record at "Speed 4×" and cut.

| Seconds | On the screen | Voice |
|---|---|---|
| 0-6 | Press "Books, and then changes her mind" | "A phone call to an invented company, answered by an AI. The call is simulated." |
| 6-20 | The greeting and the request; on the right, what the code allowed | "It offers only times that the calendar really has." |
| 20-34 | "Heard as Lora", "Heard as Fifty": she corrects both | "The line heard two things wrong. It reads everything back, so she corrects them." |
| 34-42 | "Yes", and the visit appears | "Only a yes puts it in the calendar." |
| 42-50 | "Make it Thursday at three": the visit moves | "She changes her mind. It moves it. There is only one visit." |
| 50-60 | The green record | "Your team gets it written: what was done and what is left." |

## 3. Document reader (60 seconds)

Run `npm run demo:documents` in a terminal, then `npm run demo:panel` and open http://localhost:3000/panel/ as the owner.

| Seconds | On the screen | Voice |
|---|---|---|
| 0-8 | A folder of invoices, orders and forms | "Somebody types these into a spreadsheet every week." |
| 8-18 | `npm run demo:documents` runs | "The reader takes the folder. The documents and the model are invented." |
| 18-28 | "charged 12, ordered 10" in the output | "An invoice that charges more than the order waits, and says why." |
| 28-40 | The panel, Documents, one that needs review: choose a field | "Every value is marked on the page it was read from." |
| 40-50 | Correct the field and approve | "A person fixes it in one step, and it stays written who did." |
| 50-60 | Run `npm run documents:score`: "Errors that passed without review: 0" | "The goal is not to read everything. It is never to be wrong in silence." |

## 4. The whole system (90 seconds)

Run `npm run demo:all`. It plays the day in the terminal and leaves the panel open: record both.

| Seconds | On the screen | Voice |
|---|---|---|
| 0-10 | The terminal, "1. Laura asks on the website" | "One day of an invented business. Everything here is simulated." |
| 10-22 | Her question and the answer with its document | "A question on the website, answered from the price list." |
| 22-45 | "2. Laura calls to book", up to "Do you confirm?" and the calendar line | "She calls. It offers free times, takes her details, reads them back, and books on her yes." |
| 45-58 | "3. The invoice of a supplier arrives" | "An invoice whose total does not add up is held for a person." |
| 58-66 | "4. The owner looks at it and approves it" | "The owner decides." |
| 66-80 | The panel: Home, Inbox, the call | "All of it is in one place: the chat, the call, the document and the cost." |
| 80-90 | The page of AI-automation | "And the follow-up goes on by itself. Tell me about your business." |
