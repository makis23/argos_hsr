// apps/client/src/modules/sem/components/PivotTableFields.tsx
import React, { memo } from 'react';
import { usePivotTable } from '../contexts/PivotTableContext';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import { PivotDimension, PivotMetric } from '@argos/types';
import { GripVertical } from 'lucide-react';

// Field item component (used for both dimensions and metrics)
interface FieldItemProps {
  item: PivotDimension | PivotMetric;
  index: number;
  type: 'dimension' | 'metric';
}

// Using memo to prevent unnecessary re-renders which can break drag and drop
const FieldItem: React.FC<FieldItemProps> = memo(({
  item,
  index,
  type,
}) => {
  return (
    <Draggable draggableId={`${type}-${item.id}`} index={index}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          style={{
            ...provided.draggableProps.style,
          }}
          className={`bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md px-2 py-1.5 mb-1 
            flex items-center justify-between w-full
            ${snapshot.isDragging ? 'shadow-lg' : ''}
            ${snapshot.isDragging ? 'opacity-75' : 'opacity-100'}`}
        >
          <span className="text-text-primary dark:text-text-primary-dark text-body-sm font-medium font-inter truncate mr-1">
            {item.name}
          </span>
          <GripVertical size={14} className="text-icon-inactive dark:text-icon-inactive flex-shrink-0" />
        </div>
      )}
    </Draggable>
  );
});

FieldItem.displayName = 'FieldItem';

// Container for fields
interface FieldContainerProps {
  title: string;
  description: string;
  droppableId: string;
  items: (PivotDimension | PivotMetric)[];
  isIncluded: boolean;
  type: 'dimension' | 'metric';
  acceptsType: 'dimension' | 'metric';
}

const FieldContainer: React.FC<FieldContainerProps> = memo(({
  title,
  description,
  droppableId,
  items,
  isIncluded,
  type,
  acceptsType
}) => {
  return (
    <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-3 w-full border border-border dark:border-border-dark">
      <h3 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">{title}</h3>
      {description && <p className="text-xs text-text-subtitle dark:text-text-subtitle-dark mb-2 font-inter">{description}</p>}
      
      <Droppable droppableId={droppableId}>
        {(provided, snapshot) => {
          // Determine if the current dragged item is of the wrong type
          const isDraggingWrongType = snapshot.isDraggingOver && 
            snapshot.draggingOverWith &&
            !snapshot.draggingOverWith.startsWith(acceptsType);
          
          return (
            <div
              ref={provided.innerRef}
              {...provided.droppableProps}
              className={`min-h-[100px] rounded-md transition-colors duration-200 p-1.5
                ${snapshot.isDraggingOver && !isDraggingWrongType ? 'bg-container-info-muted dark:bg-container-info-muted-dark' : ''}
                ${isDraggingWrongType ? 'bg-container-error-muted dark:bg-container-error-muted-dark' : ''}
                ${items.length === 0 ? 'border-2 border-dashed border-border dark:border-border-dark' : ''}`}
            >
              {items.length === 0 ? (
                <div className="text-center py-4">
                  <p className="text-body-sm text-text-caption dark:text-text-subtitle-dark font-inter">Drop here</p>
                </div>
              ) : (
                items.map((item, index) => (
                  <FieldItem
                    key={item.id}
                    item={item}
                    index={index}
                    type={type}
                  />
                ))
              )}
              {provided.placeholder}
            </div>
          );
        }}
      </Droppable>
    </div>
  );
});

FieldContainer.displayName = 'FieldContainer';

const PivotTableFields: React.FC = () => {
  const { state, dispatch } = usePivotTable();
  const { dimensions, metrics } = state;
  
  const includedDimensions = dimensions.filter((d) => d.included);
  const notIncludedDimensions = dimensions.filter((d) => !d.included);
  
  const includedMetrics = metrics.filter((m) => m.included);
  const notIncludedMetrics = metrics.filter((m) => !m.included);
  
  const handleDragEnd = (result: DropResult) => {
    const { source, destination } = result;
    
    // Dropped outside a droppable area
    if (!destination) return;
    
    // Dropped in the same place
    if (
      source.droppableId === destination.droppableId &&
      source.index === destination.index
    ) {
      return;
    }

    // Handle dimension drags
    if (result.draggableId.startsWith('dimension')) {
      // Handle within included dimensions list
      if (source.droppableId === 'dimension-included' && destination.droppableId === 'dimension-included') {
        const newIncludedDimensions = Array.from(includedDimensions);
        const [removed] = newIncludedDimensions.splice(source.index, 1);
        if (!removed) return;
        newIncludedDimensions.splice(destination.index, 0, removed);
        
        // Create a new ordered dimensions array
        const newDimensions = [...dimensions.filter(d => !d.included)];
        newIncludedDimensions.forEach(dim => {
          const index = dimensions.findIndex(d => d.id === dim.id);
          if (index !== -1) {
            newDimensions.push({ ...dimensions[index]!, included: true });
          }
        });
        
        dispatch({ type: 'SET_DIMENSIONS', payload: newDimensions });
      }
      
      // Handle within not included dimensions list
      else if (source.droppableId === 'dimension-not-included' && destination.droppableId === 'dimension-not-included') {
        const newNotIncludedDimensions = Array.from(notIncludedDimensions);
        const [removed] = newNotIncludedDimensions.splice(source.index, 1);
        if (!removed) return;
        newNotIncludedDimensions.splice(destination.index, 0, removed);
        
        // Create a new ordered dimensions array
        const newDimensions = [...dimensions.filter(d => d.included)];
        newNotIncludedDimensions.forEach(dim => {
          const index = dimensions.findIndex(d => d.id === dim.id);
          if (index !== -1) {
            newDimensions.push({ ...dimensions[index]!, included: false });
          }
        });
        
        dispatch({ type: 'SET_DIMENSIONS', payload: newDimensions });
      }
      
      // Handle from not included to included dimensions
      else if (source.droppableId === 'dimension-not-included' && destination.droppableId === 'dimension-included') {
        const dimensionToInclude = notIncludedDimensions[source.index];
        if (!dimensionToInclude) return;
        
        // Update the dimension to be included
        const updatedDimensions = dimensions.map(dim => 
          dim.id === dimensionToInclude.id ? { ...dim, included: true } : dim
        );
        
        // Get all included dimensions with the newly included one
        const allIncludedDimensions = updatedDimensions.filter(d => d.included);
        
        // Create a correctly ordered array 
        const orderedIncludedDimensions = [...includedDimensions];
        // Insert the new dimension at the destination index
        orderedIncludedDimensions.splice(destination.index, 0, dimensionToInclude);
        
        // Create the final array
        const finalDimensions = [...updatedDimensions.filter(d => !d.included)];
        orderedIncludedDimensions.forEach(dim => {
          const index = updatedDimensions.findIndex(d => d.id === dim.id);
          if (index !== -1) {
            finalDimensions.push({ ...updatedDimensions[index]!, included: true });
          }
        });
        
        dispatch({ type: 'SET_DIMENSIONS', payload: finalDimensions });
      }
      
      // Handle from included to not included dimensions
      else if (source.droppableId === 'dimension-included' && destination.droppableId === 'dimension-not-included') {
        const dimensionToExclude = includedDimensions[source.index];
        if (!dimensionToExclude) return;
        
        // Update the dimension to be excluded
        const updatedDimensions = dimensions.map(dim => 
          dim.id === dimensionToExclude.id ? { ...dim, included: false } : dim
        );
        
        // Get all not included dimensions with the newly excluded one
        const allNotIncludedDimensions = updatedDimensions.filter(d => !d.included);
        
        // Create a correctly ordered array 
        const orderedNotIncludedDimensions = [...notIncludedDimensions];
        // Insert the new dimension at the destination index
        orderedNotIncludedDimensions.splice(destination.index, 0, dimensionToExclude);
        
        // Create the final array
        const finalDimensions = [...updatedDimensions.filter(d => d.included)];
        orderedNotIncludedDimensions.forEach(dim => {
          const index = updatedDimensions.findIndex(d => d.id === dim.id);
          if (index !== -1) {
            finalDimensions.push({ ...updatedDimensions[index]!, included: false });
          }
        });
        
        dispatch({ type: 'SET_DIMENSIONS', payload: finalDimensions });
      }
    }
    
    // Handle metric drags
    else if (result.draggableId.startsWith('metric')) {
      // Handle within included metrics list
      if (source.droppableId === 'metric-included' && destination.droppableId === 'metric-included') {
        const newIncludedMetrics = Array.from(includedMetrics);
        const [removed] = newIncludedMetrics.splice(source.index, 1);
        if (!removed) return;
        newIncludedMetrics.splice(destination.index, 0, removed);
        
        // Create a new ordered metrics array
        const newMetrics = [...metrics.filter(m => !m.included)];
        newIncludedMetrics.forEach(metric => {
          const index = metrics.findIndex(m => m.id === metric.id);
          if (index !== -1) {
            newMetrics.push({ ...metrics[index]!, included: true });
          }
        });
        
        dispatch({ type: 'SET_METRICS', payload: newMetrics });
      }
      
      // Handle within not included metrics list
      else if (source.droppableId === 'metric-not-included' && destination.droppableId === 'metric-not-included') {
        const newNotIncludedMetrics = Array.from(notIncludedMetrics);
        const [removed] = newNotIncludedMetrics.splice(source.index, 1);
        if (!removed) return;
        newNotIncludedMetrics.splice(destination.index, 0, removed);
        
        // Create a new ordered metrics array
        const newMetrics = [...metrics.filter(m => m.included)];
        newNotIncludedMetrics.forEach(metric => {
          const index = metrics.findIndex(m => m.id === metric.id);
          if (index !== -1) {
            newMetrics.push({ ...metrics[index]!, included: false });
          }
        });
        
        dispatch({ type: 'SET_METRICS', payload: newMetrics });
      }
      
      // Handle from not included to included metrics
      else if (source.droppableId === 'metric-not-included' && destination.droppableId === 'metric-included') {
        const metricToInclude = notIncludedMetrics[source.index];
        if (!metricToInclude) return;
        
        // Update the metric to be included
        const updatedMetrics = metrics.map(metric => 
          metric.id === metricToInclude.id ? { ...metric, included: true } : metric
        );
        
        // Create a correctly ordered array 
        const orderedIncludedMetrics = [...includedMetrics];
        // Insert the new metric at the destination index
        orderedIncludedMetrics.splice(destination.index, 0, metricToInclude);
        
        // Create the final array
        const finalMetrics = [...updatedMetrics.filter(m => !m.included)];
        orderedIncludedMetrics.forEach(metric => {
          const index = updatedMetrics.findIndex(m => m.id === metric.id);
          if (index !== -1) {
            finalMetrics.push({ ...updatedMetrics[index]!, included: true });
          }
        });
        
        dispatch({ type: 'SET_METRICS', payload: finalMetrics });
      }
      
      // Handle from included to not included metrics
      else if (source.droppableId === 'metric-included' && destination.droppableId === 'metric-not-included') {
        const metricToExclude = includedMetrics[source.index];
        if (!metricToExclude) return;
        
        // Update the metric to be excluded
        const updatedMetrics = metrics.map(metric => 
          metric.id === metricToExclude.id ? { ...metric, included: false } : metric
        );
        
        // Create a correctly ordered array 
        const orderedNotIncludedMetrics = [...notIncludedMetrics];
        // Insert the new metric at the destination index
        orderedNotIncludedMetrics.splice(destination.index, 0, metricToExclude);
        
        // Create the final array
        const finalMetrics = [...updatedMetrics.filter(m => m.included)];
        orderedNotIncludedMetrics.forEach(metric => {
          const index = updatedMetrics.findIndex(m => m.id === metric.id);
          if (index !== -1) {
            finalMetrics.push({ ...updatedMetrics[index]!, included: false });
          }
        });
        
        dispatch({ type: 'SET_METRICS', payload: finalMetrics });
      }
    }
  };
  
  return (
    <div className="mb-6">
      <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark mb-4 font-inter">Fields</h2>

      <DragDropContext onDragEnd={handleDragEnd}>
        {/* Main grid with Dimensions and Metrics side by side */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-md-2">
          {/* Dimensions Section */}
          <div>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-3 font-inter">Dimensions</h3>
            {/* Two-column layout for Not Included and Included */}
            <div className="grid grid-cols-2 gap-4 max-w-2xl">
              <div className="max-w-xs">
                <FieldContainer
                  title="Not Included"
                  description=""
                  droppableId="dimension-not-included"
                  items={notIncludedDimensions}
                  isIncluded={false}
                  type="dimension"
                  acceptsType="dimension"
                />
              </div>
              <div className="max-w-xs">
                <FieldContainer
                  title="Included"
                  description=""
                  droppableId="dimension-included"
                  items={includedDimensions}
                  isIncluded={true}
                  type="dimension"
                  acceptsType="dimension"
                />
              </div>
            </div>
          </div>

          {/* Metrics Section */}
          <div>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-3 font-inter">Metrics</h3>
            {/* Two-column layout for Not Included and Included */}
            <div className="grid grid-cols-2 gap-4 max-w-2xl">
              <div className="max-w-xs">
                <FieldContainer
                  title="Not Included"
                  description=""
                  droppableId="metric-not-included"
                  items={notIncludedMetrics}
                  isIncluded={false}
                  type="metric"
                  acceptsType="metric"
                />
              </div>
              <div className="max-w-xs">
                <FieldContainer
                  title="Included"
                  description=""
                  droppableId="metric-included"
                  items={includedMetrics}
                  isIncluded={true}
                  type="metric"
                  acceptsType="metric"
                />
              </div>
            </div>
          </div>
        </div>
      </DragDropContext>
    </div>
  );
};

export default PivotTableFields;