const Sequence = require('../models/Sequence')

async function nextCounter(key) {
  let sequence
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      sequence = await Sequence.findOneAndUpdate(
        { _id: key },
        { $inc: { value: 1 } },
        { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
      )
      break
    } catch (error) {
      if (error.code !== 11000 || attempt === 4) throw error
    }
  }
  return sequence.value
}

async function nextIdentifier(prefix, date = new Date()) {
  const year = date.getFullYear()
  const value = await nextCounter(`${prefix.toLowerCase()}-${year}`)
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`
}

module.exports = { nextCounter, nextIdentifier }
