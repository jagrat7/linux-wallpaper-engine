import { Component } from 'react'
import { notePage } from '@/lib/page-motion'

/**
 * Notes where the page's blocks are each time `move` changes, before anything on the page does.
 * A class, as no hook runs that early.
 */
export class BeforeMove extends Component<{ move: string }> {
  override getSnapshotBeforeUpdate(previous: { move: string }) {
    if (previous.move !== this.props.move) notePage()
    return null
  }

  override componentDidUpdate() {}

  override render() {
    return null
  }
}
