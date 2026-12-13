import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { boldRuns, chatBlocks } from '../../lib/chef/chat-text'

// How an AI reply is laid out in the chat: paragraphs, bullet and numbered lists, and bold. Nothing else is markup.

describe('chat replies', () => {
  it('splits paragraphs on blank lines and keeps single line breaks inside one', () => {
    assert.deepEqual(chatBlocks('Sear it skin down.\nStart in a cold pan.\n\nRest it five minutes.'), [
      { type: 'p', lines: ['Sear it skin down.', 'Start in a cold pan.'] },
      { type: 'p', lines: ['Rest it five minutes.'] },
    ])
  })

  it('groups bullet and numbered lines into lists, next to the text around them', () => {
    assert.deepEqual(chatBlocks('You need:\n- duck breast\n* salt\n\n1. Score the skin\n2) Season\nDone.'), [
      { type: 'p', lines: ['You need:'] },
      { type: 'ul', items: ['duck breast', 'salt'] },
      { type: 'ol', items: ['Score the skin', 'Season'] },
      { type: 'p', lines: ['Done.'] },
    ])
  })

  it('handles Windows line endings and stray blank lines', () => {
    assert.deepEqual(chatBlocks('\r\n\r\nOne\r\n\r\n\r\nTwo\r\n'), [
      { type: 'p', lines: ['One'] },
      { type: 'p', lines: ['Two'] },
    ])
    assert.deepEqual(chatBlocks(''), [])
  })

  it('makes **bold** bold, and leaves an unclosed ** and any HTML as plain text', () => {
    assert.deepEqual(boldRuns('Use **cold** pan'), [
      { text: 'Use ', bold: false },
      { text: 'cold', bold: true },
      { text: ' pan', bold: false },
    ])
    assert.deepEqual(boldRuns('5 ** 2'), [{ text: '5 ** 2', bold: false }])
    assert.deepEqual(boldRuns('<img src=x onerror=alert(1)>'), [{ text: '<img src=x onerror=alert(1)>', bold: false }])
  })
})
