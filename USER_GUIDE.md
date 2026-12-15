# User guide: what to ask Claude

Once Strapline is connected, just talk to Claude normally. You do not need to name tools or dates in a special format. Claude works out the date range from what you say ("this week", "last month", "since I started creatine").

## Quick check-ins

- "Give me my WHOOP daily summary."
- "How recovered am I today?"
- "How did I sleep last night?"
- "What was my strain yesterday and what did I do?"

## Sleep

- "How did I sleep this week?"
- "Is my sleep getting more or less consistent over the last month?"
- "What time do I usually fall asleep, and how does that change on weekends?"
- "How much deep sleep and REM am I getting on average?"
- "On nights I slept under 7 hours, what was my recovery the next day?"

## Recovery

- "Show my recovery and HRV trend for the last 30 days."
- "Compare my recovery on gym days versus rest days."
- "What were my three lowest-recovery days this month, and what happened the day before each?"
- "Is my resting heart rate creeping up?"

## Training

- "Am I doing too much? Look at my strain and recovery over the last two weeks."
- "Summarize my workouts this month by sport."
- "How much time do I spend in heart rate zones 4 and 5 each week?"
- "Plan tomorrow's training based on how recovered I am."

## Putting it together

- "Give me a weekly review: sleep, recovery, strain, and one thing to change next week."
- "I had a rough night. Was it a one-off or a pattern?"
- "I'm travelling next week. What should I watch in my data?"
- "Did my alcohol-free January change my HRV?" (Tell Claude which dates; it only sees what WHOOP recorded.)

## Tips

- **Be specific about time.** "Last 14 days" beats "recently".
- **Ask for comparisons to yourself.** Your own baseline matters far more than anyone else's numbers.
- **Ask why, but expect honesty.** Claude can point out patterns in your data. It cannot tell you what caused them, and it should not diagnose anything.
- **Today's data may be incomplete.** Recovery appears after WHOOP scores your sleep, and today's strain is still growing.
- **Use the skills.** If you installed them (see the [README](README.md#skills)), phrases like "weekly recovery review", "sleep coach" or "training load check" trigger a structured answer.

## If Claude says it can't reach WHOOP

It will usually tell you what to do. The common fix is running `node dist/cli.js auth` in Terminal to sign in again, or `node dist/cli.js doctor` to see what is wrong.

Strapline is not medical advice. Check with a clinician about health concerns.
