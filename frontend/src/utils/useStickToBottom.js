import { useEffect, useRef } from 'react'

// Keeps a list at the bottom while its content grows, such as images that load late,
// until the reader scrolls up. Give the returned ref to the element around the content.
export const useStickToBottom = (listRef, chatId) => {
  const contentRef = useRef(null)
  const atBottom = useRef(true)

  useEffect(() => {
    atBottom.current = true
  }, [chatId])

  useEffect(() => {
    const list = listRef.current
    let { scrollTop, clientHeight } = list

    const onScroll = () => {
      const distance = list.scrollHeight - list.scrollTop - list.clientHeight
      if (distance < 50) atBottom.current = true
      else if (list.scrollTop < scrollTop) atBottom.current = false
      scrollTop = list.scrollTop
    }

    const observer = new ResizeObserver(() => {
      if (atBottom.current) list.scrollTop = list.scrollHeight
      // The message box or the keyboard took up space
      else if (list.clientHeight < clientHeight) list.scrollTop += clientHeight - list.clientHeight
      clientHeight = list.clientHeight
    })

    // Opening a long message leaves the reader where they were
    const onClick = event => {
      if (event.target.closest('.read-more')) atBottom.current = false
    }

    list.addEventListener('scroll', onScroll)
    list.addEventListener('click', onClick)
    observer.observe(list)
    observer.observe(contentRef.current)
    return () => {
      list.removeEventListener('scroll', onScroll)
      list.removeEventListener('click', onClick)
      observer.disconnect()
    }
  }, [])

  return contentRef
}
