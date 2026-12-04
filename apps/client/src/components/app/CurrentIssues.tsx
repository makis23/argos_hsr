import React from 'react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'

const CurrentIssues = () => {


  
  return (
    <Card className="border shadow-sm ">
    <CardHeader className="flex flex-row items-center justify-between px-4 pt-4 pb-2">
      <CardTitle className="text-base font-semibold">Current Issues</CardTitle>
      <select className="text-sm bg-transparent border rounded px-2 py-1">
        <option>All</option>
      </select>
    </CardHeader>
    <CardContent className="px-4 py-2">
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-red-50 rounded-lg p-4 flex flex-col items-center justify-center">
          <div className="text-[#D44468] text-4xl font-medium">15</div>
          <div className="text-[#D44468] text-sm mt-1">Open</div>
        </div>
        <div className="bg-blue-50 rounded-lg p-4 flex flex-col items-center justify-center">
          <div className="text-blue-500 text-4xl font-medium">8</div>
          <div className="text-blue-500 text-sm mt-1">Fix In Progress</div>
        </div>
        <div className="bg-green-50 rounded-lg p-4 flex flex-col items-center justify-center">
          <div className="text-green-500 text-4xl font-medium">5</div>
          <div className="text-green-500 text-sm mt-1">Resolved Today</div>
        </div>
        <div className="bg-gray-50 rounded-lg p-4 flex flex-col items-center justify-center">
          <div className="text-gray-500 text-4xl font-medium">4</div>
          <div className="text-gray-500 text-sm mt-1">Muted</div>
        </div>
      </div>
    </CardContent>
  </Card>
  )
}

export default CurrentIssues
